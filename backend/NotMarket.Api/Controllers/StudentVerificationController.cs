using System.Globalization;
using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using NotMarket.Api.Contracts;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;
using NotMarket.Api.Services;

namespace NotMarket.Api.Controllers;

[ApiController]
[Route("api/student/verifications")]
[Authorize(Policy = "StudentOnly")]
public sealed class StudentVerificationsController(
    AppDbContext db,
    IVerificationDocumentStorage storage,
    ILogger<StudentVerificationsController> logger,
    VerificationClock verificationClock)
    : ControllerBase
{
    [HttpGet("account-status")]
    [ResponseCache(
        NoStore = true,
        Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> GetAccountStatus(
        CancellationToken cancellationToken)
    {
        var userId = GetUserId();

        if (userId is null)
        {
            return Unauthorized();
        }

        var account = await db.Users
            .AsNoTracking()
            .Where(x =>
                x.Id == userId.Value &&
                x.Role == UserRole.Student)
            .Select(x => new { x.Status })
            .SingleOrDefaultAsync(cancellationToken);

        if (account is null)
        {
            return Forbid();
        }

        return Ok(new
        {
            accountStatus = account.Status.ToString()
        });
    }

    private const long MaxFileSize =
        10 * 1024 * 1024;

    /*
     * Öğrencinin kendi doğrulamalarını listeler.
     *
     * GET /api/student/verifications
     */
    [HttpGet]
    public async Task<
        ActionResult<
            IReadOnlyList<StudentVerificationListItemResponse>>>
        GetMine(
            CancellationToken cancellationToken)
    {
        var userId =
            GetUserId();

        if (userId is null)
        {
            return Unauthorized();
        }

        var items =
            await db.StudentVerifications
                .AsNoTracking()
                .Where(
                    x =>
                        x.UserId ==
                        userId.Value)
                .OrderByDescending(
                    x => x.CreatedAt)
                .Select(
                    x =>
                        new StudentVerificationListItemResponse(
                            x.Id,
                            x.UniversityName,
                            x.FacultyName,
                            x.DepartmentName,
                            x.Status.ToString(),
                            x.DocumentIssueDate,
                            x.ReviewNote,
                            x.ReviewedAt,
                            x.ExpiresAt,
                            x.CreatedAt))
                .ToListAsync(
                    cancellationToken);

        // NOTMARK_VERIFICATION_DELETE_V4
        // Öğrencinin listesinden kaldırdığı reddedilmiş
        // doğrulamalar güvenlik kayıtlarında korunur.

        var dismissedIds = await db.AuditLogs
            .AsNoTracking()
            .Where(x =>
                x.ActorUserId == userId.Value &&
                x.Action == "StudentVerificationDismissed" &&
                x.EntityType == "StudentVerification")
            .Select(x => x.EntityId)
            .ToListAsync(cancellationToken);

        var dismissedSet = dismissedIds.ToHashSet(
            StringComparer.OrdinalIgnoreCase);

        var visibleItems = items
            .Where(x => !dismissedSet.Contains(
                x.Id.ToString("D")))
            .ToList();

        return Ok(visibleItems);
    }

    /*
     * Öğrencinin kendi Pending doğrulama
     * başvurusunu siler.
     *
     * DELETE:
     * /api/student/verifications/{verificationId}
     */
    [HttpDelete("{verificationId:guid}")]
    public async Task<IActionResult> DeletePending(
        Guid verificationId,
        CancellationToken cancellationToken)
    {
        var userId =
            GetUserId();

        if (userId is null)
        {
            return Unauthorized();
        }

        /*
         * Doğrulama kaydı hem verilen ID'ye hem de
         * giriş yapan öğrenciye ait olmalıdır.
         */
        var verification =
            await db.StudentVerifications
                .SingleOrDefaultAsync(
                    x =>
                        x.Id ==
                            verificationId &&
                        x.UserId ==
                            userId.Value,
                    cancellationToken);

        if (verification is null)
        {
            return NotFound(new
            {
                message =
                    "Doğrulama kaydı bulunamadı."
            });
        }

        // Reddedilen doğrulama listeden kaldırılabilir.
        // Güvenlik inceleme kaydı ve belge korunur.
        // İşlem yalnızca kaydın sahibi tarafından yapılır.
        if (
            verification.Status ==
            VerificationStatus.Rejected
        )
        {
            var entityId =
                verification.Id.ToString("D");

            var dismissed = await db.AuditLogs
                .AnyAsync(
                    x =>
                        x.ActorUserId == userId.Value &&
                        x.Action == "StudentVerificationDismissed" &&
                        x.EntityType == "StudentVerification" &&
                        x.EntityId == entityId,
                    cancellationToken);

            if (!dismissed)
            {
                db.AuditLogs.Add(new AuditLog
                {
                    ActorUserId = userId.Value,
                    Action = "StudentVerificationDismissed",
                    EntityType = "StudentVerification",
                    EntityId = entityId
                });

                await db.SaveChangesAsync(
                    cancellationToken);
            }

            return NoContent();
        }

        /*
         * Pending başvuru gerçekten silinir.
         * Approved kayıt silinemez.
         */
        if (
            verification.Status !=
            VerificationStatus.Pending
        )
        {
            return Conflict(new
            {
                message =
                    "Yalnızca inceleme bekleyen doğrulamalar silinebilir."
            });
        }

        var documentPath =
            verification.DocumentBlobPath;

        /*
         * Önce veritabanı kaydı silinir.
         */
        db.StudentVerifications.Remove(
            verification);

        await db.SaveChangesAsync(
            cancellationToken);

        /*
         * Ardından private storage içerisindeki
         * dosya temizlenmeye çalışılır.
         *
         * Dosya silme başarısız olursa kullanıcı
         * işlemi bozulmaz; hata loglanır.
         */
        try
        {
            await storage.DeleteAsync(
                documentPath,
                cancellationToken);
        }
        catch (Exception exception)
        {
            logger.LogWarning(
                exception,
                "Silinen öğrenci doğrulamasının dosyası temizlenemedi. VerificationId: {VerificationId}, Path: {DocumentPath}",
                verificationId,
                documentPath);
        }

        return NoContent();
    }

    /*
     * Yeni öğrenci doğrulama başvurusu oluşturur.
     *
     * POST /api/student/verifications
     */
    [HttpPost]
    [Consumes("multipart/form-data")]
    public async Task<
        ActionResult<StudentVerificationCreatedResponse>>
        Upload(
            [FromForm]
            StudentVerificationUploadRequest request,
            CancellationToken cancellationToken)
    {
        var userId =
            GetUserId();

        if (userId is null)
        {
            return Unauthorized();
        }

        /*
         * Canonical akademik ID alanları
         * zorunludur.
         */
        if (
            request.UniversityId ==
                Guid.Empty ||
            request.AcademicUnitId ==
                Guid.Empty ||
            request.AcademicProgramId ==
                Guid.Empty
        )
        {
            return BadRequest(new
            {
                message =
                    "Üniversite, akademik birim ve bölüm/program seçimi zorunludur."
            });
        }

        /*
         * Üniversite:
         * - mevcut olmalı,
         * - aktif olmalı,
         * - Türkiye'ye ait olmalı.
         */
        var university =
            await db.AcademicUniversities
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    x =>
                        x.Id ==
                            request.UniversityId &&
                        x.IsActive &&
                        x.CountryCode ==
                            "TR",
                    cancellationToken);

        if (university is null)
        {
            return BadRequest(new
            {
                message =
                    "Geçerli bir Türkiye üniversitesi seçmelisiniz."
            });
        }

        /*
         * Akademik birim:
         * - mevcut olmalı,
         * - aktif olmalı,
         * - seçilen üniversiteye bağlı olmalı.
         */
        var academicUnit =
            await db.AcademicUnits
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    x =>
                        x.Id ==
                            request.AcademicUnitId &&
                        x.UniversityId ==
                            university.Id &&
                        x.IsActive,
                    cancellationToken);

        if (academicUnit is null)
        {
            return BadRequest(new
            {
                message =
                    "Seçilen akademik birim bu üniversiteye bağlı değil veya aktif değil."
            });
        }

        /*
         * Akademik program:
         * - mevcut olmalı,
         * - aktif olmalı,
         * - seçilen akademik birime bağlı olmalı.
         */
        var academicProgram =
            await db.AcademicPrograms
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    x =>
                        x.Id ==
                            request.AcademicProgramId &&
                        x.AcademicUnitId ==
                            academicUnit.Id &&
                        x.IsActive,
                    cancellationToken);

        if (academicProgram is null)
        {
            return BadRequest(new
            {
                message =
                    "Seçilen bölüm veya program bu akademik birime bağlı değil veya aktif değil."
            });
        }

        /*
         * Dosya gönderilmiş olmalıdır.
         */
        if (
            request.Document is null ||
            request.Document.Length == 0
        )
        {
            return BadRequest(new
            {
                code = "INVALID_DOCUMENT",
                message =
                    "Öğrenci belgesi dosyası boş olamaz."
            });
        }

        /*
         * Maksimum dosya boyutu:
         * 10 MB.
         */
        if (
            request.Document.Length >
            MaxFileSize
        )
        {
            return BadRequest(new
            {
                code = "INVALID_DOCUMENT",
                message =
                    "Öğrenci belgesi en fazla 10 MB olabilir."
            });
        }

        /*
         * Dosya uzantısı PDF olmalıdır.
         */
        if (
            !string.Equals(
                Path.GetExtension(
                    request.Document.FileName),
                ".pdf",
                StringComparison.OrdinalIgnoreCase)
        )
        {
            return BadRequest(new
            {
                code = "INVALID_DOCUMENT",
                message =
                    "Öğrenci belgesi PDF formatında olmalıdır."
            });
        }

        /*
         * Yalnızca dosya uzantısına güvenilmez.
         *
         * Dosya içeriğinin %PDF- başlığıyla
         * başlaması gerekir.
         */
        if (
            !await UploadedPdfValidator.IsValidAsync(
                request.Document,
                cancellationToken)
        )
        {
            return BadRequest(new
            {
                code = "INVALID_DOCUMENT",
                message =
                    "PDF açılamadı. Geçerli, şifresiz bir PDF yükleyin."
            });
        }

        /*
         * Belge tarihi yyyy-MM-dd formatında
         * olmalıdır.
         */
        if (
            !DateOnly.TryParseExact(
                request.DocumentIssueDate,
                "yyyy-MM-dd",
                CultureInfo.InvariantCulture,
                DateTimeStyles.None,
                out var documentIssueDate)
        )
        {
            return BadRequest(new
            {
                code = "INVALID_DOCUMENT_DATE",
                message =
                    "Belge tarihi yyyy-MM-dd formatında olmalıdır."
            });
        }

        var now = verificationClock.UtcNow;

        var today =
            verificationClock.GetIstanbulDate(now);

        /*
         * Belge tarihi gelecekte olamaz.
         */
        if (documentIssueDate > today)
        {
            return BadRequest(new
            {
                code = "INVALID_DOCUMENT_DATE",
                message =
                    "Belge tarihi gelecekte olamaz."
            });
        }

        /*
         * Öğrenci belgesi son 30 gün içerisinde
         * alınmış olmalıdır.
         */
        if (
            documentIssueDate <
            today.AddDays(-30)
        )
        {
            return BadRequest(new
            {
                code = "INVALID_DOCUMENT_DATE",
                message =
                    "Öğrenci belgesi son 30 gün içinde alınmış olmalıdır."
            });
        }

        /*
         * Yüklenen PDF'in SHA-256 hash değeri
         * hesaplanır.
         */
        var documentHash =
            await CalculateSha256Async(
                request.Document,
                cancellationToken);

        /*
         * Aynı PDF daha önce herhangi bir
         * doğrulamada kullanılmış mı?
         */
        // PostgreSQL transaction-scoped locks coordinate every API process.
        // Lock the student first, then the global document hash, using separate
        // advisory-lock namespaces. Collisions only serialize unrelated uploads.
        // ReadCommitted ensures waiting transactions see the committed winner.
        // The InMemory regression provider intentionally has no SQL locks.
        await using var transaction = db.Database.IsNpgsql()
            ? await db.Database.BeginTransactionAsync(
                System.Data.IsolationLevel.ReadCommitted, cancellationToken)
            : null;

        if (transaction is not null)
        {
            var studentLockKey = userId.Value.ToString("D");
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(730301, hashtext({studentLockKey}))",
                cancellationToken);
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(730302, hashtext({documentHash}))",
                cancellationToken);
        }

        var documentAlreadyExists =
            await db.StudentVerifications
                .AsNoTracking()
                .AnyAsync(
                    x =>
                        x.DocumentHash ==
                            documentHash,
                    cancellationToken);

        if (documentAlreadyExists)
        {
            return Conflict(new
            {
                code = "DUPLICATE_DOCUMENT",
                message =
                    "Bu öğrenci belgesi daha önce sisteme yüklenmiş."
            });
        }

        /*
         * Aynı öğrenci aynı canonical akademik
         * alan için Pending başvuruya sahip mi?
         *
         * UniversityId, AcademicUnitId veya
         * AcademicProgramId bulunmayan eski
         * kayıtlar için snapshot isimleri
         * yedek kontrol olarak kullanılır.
         */
        var duplicatePending =
            await db.StudentVerifications
                .AsNoTracking()
                .AnyAsync(
                    x =>
                        x.UserId ==
                            userId.Value &&

                        (
                            x.UniversityId ==
                                university.Id ||

                            (
                                x.UniversityId ==
                                    null &&
                                x.UniversityName ==
                                    university.Name
                            )
                        ) &&

                        (
                            x.AcademicUnitId ==
                                academicUnit.Id ||

                            (
                                x.AcademicUnitId ==
                                    null &&
                                x.FacultyName ==
                                    academicUnit.Name
                            )
                        ) &&

                        (
                            x.AcademicProgramId ==
                                academicProgram.Id ||

                            (
                                x.AcademicProgramId ==
                                    null &&
                                x.DepartmentName ==
                                    academicProgram.Name
                            )
                        ) &&

                        x.Status ==
                            VerificationStatus.Pending,
                    cancellationToken);

        if (duplicatePending)
        {
            return Conflict(new
            {
                code = "PENDING_VERIFICATION",
                message =
                    "Bu üniversite, akademik birim ve bölüm/program için zaten bekleyen bir doğrulamanız var."
            });
        }

        /*
         * Aynı canonical akademik alan için halen
         * aktif Approved doğrulama var mı?
         */
        var activeVerificationExists =
            await db.StudentVerifications
                .AsNoTracking()
                .AnyAsync(
                    x =>
                        x.UserId ==
                            userId.Value &&

                        (
                            x.UniversityId ==
                                university.Id ||

                            (
                                x.UniversityId ==
                                    null &&
                                x.UniversityName ==
                                    university.Name
                            )
                        ) &&

                        (
                            x.AcademicUnitId ==
                                academicUnit.Id ||

                            (
                                x.AcademicUnitId ==
                                    null &&
                                x.FacultyName ==
                                    academicUnit.Name
                            )
                        ) &&

                        (
                            x.AcademicProgramId ==
                                academicProgram.Id ||

                            (
                                x.AcademicProgramId ==
                                    null &&
                                x.DepartmentName ==
                                    academicProgram.Name
                            )
                        ) &&

                        x.Status ==
                            VerificationStatus.Approved &&

                        (
                            x.ExpiresAt ==
                                null ||
                            x.ExpiresAt >
                                now
                        ),
                    cancellationToken);

        if (activeVerificationExists)
        {
            return Conflict(new
            {
                code = "ACTIVE_VERIFICATION",
                message =
                    "Bu üniversite, akademik birim ve bölüm/program için zaten aktif bir öğrenci doğrulamanız bulunuyor."
            });
        }

        /*
         * PDF private storage'a kaydedilir.
         */
        var relativePath =
            await storage.SaveAsync(
                userId.Value,
                request.Document,
                cancellationToken);

        /*
         * Yeni doğrulama canonical ID'ler ve
         * snapshot isimleriyle oluşturulur.
         *
         * Snapshot isimleri frontend'den değil,
         * backend master tablolarından alınır.
         */
        var verification =
            new StudentVerification
            {
                UserId =
                    userId.Value,

                UniversityId =
                    university.Id,

                AcademicUnitId =
                    academicUnit.Id,

                AcademicProgramId =
                    academicProgram.Id,

                UniversityName =
                    university.Name,

                FacultyName =
                    academicUnit.Name,

                DepartmentName =
                    academicProgram.Name,

                DocumentBlobPath =
                    relativePath,

                DocumentHash =
                    documentHash,

                DocumentIssueDate =
                    documentIssueDate,

                Status =
                    VerificationStatus.Pending,

                ExpiresAt =
                    null
            };

        db.StudentVerifications.Add(
            verification);

        try
        {
            await db.SaveChangesAsync(
                cancellationToken);
        }
        catch (Exception exception)
        {
            /*
             * Veritabanına kayıt işlemi başarısız
             * olursa storage'a yazılmış PDF'in
             * yetim kalmaması için temizlenir.
             */
            try
            {
                await storage.DeleteAsync(
                    relativePath,
                    CancellationToken.None);
            }
            catch (Exception cleanupException)
            {
                logger.LogWarning(
                    cleanupException,
                    "Başarısız doğrulama kaydının dosyası temizlenemedi. Path: {DocumentPath}",
                    relativePath);
            }

            // Keep the existing global unique index as a second line of defense
            // (including writes from an older application instance).
            if (exception is DbUpdateException
                {
                    InnerException: Npgsql.PostgresException
                    {
                        SqlState: Npgsql.PostgresErrorCodes.UniqueViolation,
                        ConstraintName: "IX_StudentVerifications_DocumentHash"
                    }
                })
            {
                return Conflict(new
                {
                    code = "DUPLICATE_DOCUMENT",
                    message = "Bu öğrenci belgesi daha önce sisteme yüklenmiş."
                });
            }

            throw;
        }

        if (transaction is not null)
            await transaction.CommitAsync(cancellationToken);

        /*
         * Oluşturulan doğrulama kaydını
         * frontend'e döndürür.
         */
        return Created(
            $"/api/student/verifications/{verification.Id}",
            new StudentVerificationCreatedResponse(
                verification.Id,
                verification.UniversityName,
                verification.FacultyName,
                verification.DepartmentName,
                verification.Status.ToString(),
                verification.DocumentIssueDate,
                verification.CreatedAt));
    }

    /*
     * JWT içindeki kullanıcı ID'sini döndürür.
     */
    private Guid? GetUserId()
    {
        var value =
            User.FindFirstValue(
                ClaimTypes.NameIdentifier);

        return Guid.TryParse(
            value,
            out var id)
            ? id
            : null;
    }

    /*
     * PDF'in SHA-256 hash değerini hesaplar.
     */
    private static async Task<string>
        CalculateSha256Async(
            IFormFile file,
            CancellationToken cancellationToken)
    {
        await using var stream =
            file.OpenReadStream();

        using var sha256 =
            SHA256.Create();

        var hash =
            await sha256.ComputeHashAsync(
                stream,
                cancellationToken);

        return Convert
            .ToHexString(hash)
            .ToLowerInvariant();
    }
}