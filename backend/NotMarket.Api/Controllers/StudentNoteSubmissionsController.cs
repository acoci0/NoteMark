using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Options;
using NotMarket.Api.Contracts;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;
using NotMarket.Api.Services;

namespace NotMarket.Api.Controllers;

[ApiController]
[Route("api/student/note-submissions")]
[Authorize(Policy = "StudentOnly")]
[TypeFilter(typeof(NotMarket.Api.Services.StudentPartitionFilter))]
public sealed class StudentNoteSubmissionsController(
    AppDbContext db,
    NotMarket.Api.Services.AccountPartitionService accountPartitions,
    INoteDocumentStorage storage,
    INoteReviewQueue reviewQueue,
    IOptions<OpenAiOptions> openAiOptions,
    ILogger<StudentNoteSubmissionsController> logger,
    IStudentEligibilityService eligibility)
    : ControllerBase
{
    /*
     * Satıcının gönderdiği son 100 notu listeler.
     *
     * GET /api/student/note-submissions
     */
    [HttpGet]
    public async Task<
        ActionResult<
            IReadOnlyList<NoteSubmissionListItemResponse>>>
        GetMine(
            CancellationToken cancellationToken)
    {
        var sellerId =
            GetUserId();

        if (sellerId is null)
        {
            return Unauthorized();
        }

        var submissions =
            await accountPartitions.SubmissionsForStudent(GetUserId())
                .AsNoTracking()
                .Where(
                    x =>
                        x.SellerId ==
                        sellerId.Value)
                .Include(
                    x => x.Request)
                .Include(
                    x => x.AiReviews)
                .OrderByDescending(
                    x => x.CreatedAt)
                .Take(100)
                .ToListAsync(
                    cancellationToken);

        var items =
            submissions
                .Select(submission =>
                {
                    var latestReview =
                        submission.AiReviews
                            .OrderByDescending(
                                x => x.ReviewedAt)
                            .FirstOrDefault();

                    return
                        new NoteSubmissionListItemResponse(
                            submission.Id,
                            submission.RequestId,
                            submission.Title,
                            submission.Request.UniversityName,
                            submission.Request.DepartmentName,
                            submission.Request.CourseName,
                            submission.Status.ToString(),
                            submission.SalePrice,
                            latestReview?.OverallScore,
                            latestReview?.Decision.ToString(),
                            !string.IsNullOrWhiteSpace(submission.GeneratedPdfBlobPath),
                            submission.PdfGenerationAttemptCount,submission.PdfGeneratedAt,
                            GetSafePdfGenerationMessage(submission.Status),latestReview?.ReviewedAt,submission.CreatedAt);
                })
                .ToList();

        return Ok(items);
    }

    /*
     * Satıcının tek bir not gönderiminin
     * ayrıntılarını ve son AI incelemesini döndürür.
     *
     * GET:
     * /api/student/note-submissions/{submissionId}
     */
    [HttpGet("{submissionId:guid}")]
    public async Task<
        ActionResult<NoteSubmissionDetailResponse>>
        GetById(
            Guid submissionId,
            CancellationToken cancellationToken)
    {
        var sellerId =
            GetUserId();

        if (sellerId is null)
        {
            return Unauthorized();
        }

        var submission =
            await accountPartitions.SubmissionsForStudent(GetUserId())
                .AsNoTracking()
                .Include(
                    x => x.Request)
                .Include(
                    x => x.AiReviews)
                .SingleOrDefaultAsync(
                    x =>
                        x.Id ==
                            submissionId &&
                        x.SellerId ==
                            sellerId.Value,
                    cancellationToken);

        if (submission is null)
        {
            return NotFound(new
            {
                message =
                    "Not gönderimi bulunamadı."
            });
        }

        var latestReview =
            submission.AiReviews
                .OrderByDescending(
                    x => x.ReviewedAt)
                .FirstOrDefault();

        var response =
            new NoteSubmissionDetailResponse(
                submission.Id,
                submission.RequestId,
                submission.Title,
                submission.Request.UniversityName,
                submission.Request.DepartmentName,
                submission.Request.CourseName,
                submission.Status.ToString(),
                submission.SalePrice,
                !string.IsNullOrWhiteSpace(
                    submission.GeneratedPdfBlobPath),
                submission.PdfGenerationAttemptCount,
                submission.PdfGeneratedAt,
                GetSafePdfGenerationMessage(
                    submission.Status),
                MapAiReview(latestReview),
                submission.CreatedAt);

        return Ok(response);
    }

    /*
     * Başarısız AI incelemesini yeniden
     * kuyruğa ekler.
     *
     * POST:
     * /api/student/note-submissions/
     * {submissionId}/retry-review
     */
    [HttpPost("{submissionId:guid}/retry-review")]
    public async Task<IActionResult> RetryReview(
        Guid submissionId,
        CancellationToken cancellationToken)
    {
        var sellerId =
            GetUserId();

        if (sellerId is null)
        {
            return Unauthorized();
        }

        var submission =
            await accountPartitions.SubmissionsForStudent(GetUserId())
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    x =>
                        x.Id ==
                            submissionId &&
                        x.SellerId ==
                            sellerId.Value,
                    cancellationToken);

        if (submission is null)
        {
            return NotFound(new
            {
                message =
                    "Not gönderimi bulunamadı."
            });
        }

        if (
            submission.Status !=
            NoteSubmissionStatus.Uploaded
        )
        {
            return Conflict(new
            {
                message =
                    "Yalnızca Uploaded durumundaki notlar yeniden incelenebilir."
            });
        }

        if (
            string.IsNullOrWhiteSpace(
                submission.OriginalBlobPath)
        )
        {
            return Conflict(new
            {
                message =
                    "İncelenecek orijinal PDF bulunamadı."
            });
        }

        using var enqueueTimeout =
            CancellationTokenSource
                .CreateLinkedTokenSource(
                    cancellationToken);

        enqueueTimeout.CancelAfter(
            TimeSpan.FromSeconds(10));

        try
        {
            await reviewQueue.EnqueueAsync(
                submission.Id,
                enqueueTimeout.Token);
        }
        catch (OperationCanceledException)
            when (!cancellationToken.IsCancellationRequested)
        {
            return StatusCode(
                StatusCodes.Status503ServiceUnavailable,
                new
                {
                    message =
                        "AI inceleme kuyruğu şu anda yoğun. Lütfen tekrar deneyin."
                });
        }

        return Accepted(new
        {
            submissionId =
                submission.Id,

            status =
                submission.Status.ToString(),

            message =
                "Not AI inceleme kuyruğuna yeniden eklendi."
        });
    }

    /*
    * Satıcı kendi oluşturulmuş PDF dosyasını
    * indirir.
    *
    * GET:
    * /api/student/note-submissions/{submissionId}/generated-document
    */
    [HttpGet(
        "{submissionId:guid}/generated-document")]
    public async Task<IActionResult>
        GetGeneratedDocument(
            Guid submissionId,
            CancellationToken cancellationToken)
    {
        var sellerId =
            GetUserId();

        if (sellerId is null)
        {
            return Unauthorized();
        }

        var submission =
            await accountPartitions.SubmissionsForStudent(GetUserId())
                .AsNoTracking()
                .Where(
                    x =>
                        x.Id ==
                            submissionId &&
                        x.SellerId ==
                            sellerId.Value)
                .Select(
                    x => new
                    {
                        x.Id,
                        x.Status,
                        x.GeneratedPdfBlobPath
                    })
                .SingleOrDefaultAsync(
                    cancellationToken);

        if (submission is null)
        {
            return NotFound(new
            {
                message =
                    "Not gönderimi bulunamadı."
            });
        }

        if (
            submission.Status !=
                NoteSubmissionStatus.Approved ||
            string.IsNullOrWhiteSpace(
                submission.GeneratedPdfBlobPath)
        )
        {
            return Conflict(new
            {
                message =
                    "Oluşturulmuş PDF henüz kullanıma hazır değil."
            });
        }

        var stream =
            await storage.OpenReadAsync(
                submission.GeneratedPdfBlobPath,
                cancellationToken);

        if (stream is null)
        {
            return NotFound(new
            {
                message =
                    "Oluşturulmuş PDF dosyası bulunamadı."
            });
        }

        return File(
            stream,
            "application/pdf",
            $"notmark-{submission.Id:N}.pdf",
            enableRangeProcessing:
                true);
    }

    // A missing row is not proof of failure: the multipart POST may not have
    // reached the handler yet. Only a committed result or fence is definitive.
    [HttpGet("attempts/{requestId:guid}/{key:guid}")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> GetAttempt(Guid requestId, Guid key, CancellationToken ct)
    {
        if (GetUserId() is not { } sellerId) return Unauthorized();
        var attempt = await FindAttemptAsync(sellerId, requestId, key, ct);
        return Ok(AttemptResult(attempt));
    }

    // An explicit user action, not a PDF retry. Fence the old key before the
    // browser is allowed to create a new one. An in-flight writer wins.
    [HttpPost("attempts/{requestId:guid}/{key:guid}/close")]
    public async Task<IActionResult> CloseAttempt(Guid requestId, Guid key, CancellationToken ct)
    {
        if (GetUserId() is not { } sellerId) return Unauthorized();
        if (requestId == Guid.Empty || key == Guid.Empty) return BadRequest();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        if (!await TryLockUploadAsync(sellerId, requestId, tx, ct))
            return Ok(new { state = "unknown" });

        var attempt = await FindAttemptAsync(sellerId, requestId, key, ct);
        if (attempt is not null) return Ok(AttemptResult(attempt));

        var request = await accountPartitions.RequestsForStudent(GetUserId()).AsNoTracking().SingleOrDefaultAsync(x =>
            x.Id == requestId && x.BuyerId != sellerId, ct);
        if (request is null || !await HasVerificationAsync(sellerId, request, ct))
            return Ok(new { state = "unknown" });

        // A previous process might have died after writing the object but
        // before committing. The shared lock protects this unclaimed path.
        await TryDeleteDocumentAsync(NoteOriginalPath.ForAttempt(sellerId, requestId, key));
        db.NoteSubmissionAttempts.Add(new() { SellerId = sellerId, RequestId = requestId, Key = key });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(CancellationToken.None);
        return Ok(new { state = "failed" });
    }

    private Task<NoteSubmissionAttempt?> FindAttemptAsync(Guid sellerId, Guid requestId, Guid key, CancellationToken ct) =>
        accountPartitions.AttemptsForStudent(GetUserId()).AsNoTracking().Include(x => x.Submission)
            .SingleOrDefaultAsync(x => x.SellerId == sellerId && x.RequestId == requestId && x.Key == key, ct);

    private static object AttemptResult(NoteSubmissionAttempt? attempt) => attempt switch
    {
        null => new { state = "unknown" },
        { Submission: null } => new { state = "failed" },
        { Submission: { } submission } => new { state = "saved", submission = CreatedResponse(submission) },
    };

    private static NoteSubmissionCreatedResponse CreatedResponse(NoteSubmission submission) =>
        new(submission.Id, submission.RequestId, submission.Title, submission.Status.ToString(), submission.CreatedAt);

    private async Task<bool> TryLockUploadAsync(
        Guid sellerId, Guid requestId, IDbContextTransaction tx, CancellationToken ct)
    {
        // Transaction-level (also compatible with transaction poolers). All keys
        // for a seller/request share the lock, not just exact replays.
        await using var command = db.Database.GetDbConnection().CreateCommand();
        command.Transaction = tx.GetDbTransaction();
        command.CommandText = "SELECT pg_try_advisory_xact_lock(hashtextextended(@scope, 810531))";
        command.CommandTimeout = 5;
        var scope = command.CreateParameter();
        scope.ParameterName = "scope";
        scope.Value = $"{sellerId:D}/{requestId:D}";
        command.Parameters.Add(scope);
        return await command.ExecuteScalarAsync(ct) is true;
    }

    private Task<bool> HasVerificationAsync(Guid sellerId, NoteRequest request, CancellationToken ct)
    {
        // SV03_CANONICAL_SUBMISSION
        return eligibility.HasCanonicalMatchAsync(
            sellerId,
            new AcademicEligibilityScope(
                request.UniversityId.GetValueOrDefault(),
                request.AcademicUnitId.GetValueOrDefault(),
                request.AcademicProgramId.GetValueOrDefault()),
            eligibility.UtcNow,
            ct);
    }

    /*
     * Satıcı el yazısı not PDF'ini yükler.
     *
     * POST /api/student/note-submissions
     */
    [HttpPost]
    [Consumes("multipart/form-data")]
    public async Task<
        ActionResult<NoteSubmissionCreatedResponse>>
        Upload(
            [FromForm]
            NoteSubmissionUploadRequest upload,
            [FromHeader(Name = "Idempotency-Key")] string? rawKey,
            CancellationToken cancellationToken)
    {
        var sellerId =
            GetUserId();

        if (sellerId is null)
        {
            return Unauthorized();
        }

        if (upload.RequestId == Guid.Empty)
        {
            return BadRequest(new
            {
                message =
                    "Not talebi seçilmelidir."
            });
        }

        if (string.IsNullOrWhiteSpace(rawKey))
            return BadRequest(new { message = "PDF göndermek için sayfayı yenileyip tekrar deneyin.",
                code = "idempotency_key_required" });
        if (!Guid.TryParseExact(rawKey, "D", out var key) || key == Guid.Empty)
            return BadRequest(new { message = "Geçersiz gönderim anahtarı." });

        await using var tx = await db.Database.BeginTransactionAsync(cancellationToken);
        if (!await TryLockUploadAsync(sellerId.Value, upload.RequestId, tx, cancellationToken))
            return Conflict(new { message = "Bu talep için bir gönderim işleniyor.", code = "upload_in_progress" });

        var prior = await FindAttemptAsync(sellerId.Value, upload.RequestId, key, cancellationToken);
        if (prior is not null)
            return prior.Submission is { } saved
                ? Accepted(CreatedResponse(saved))
                : Conflict(new { message = "Bu gönderim denemesi kapatıldı.", code = "attempt_closed" });

        var title =
            upload.Title.Trim();

        if (string.IsNullOrWhiteSpace(title))
        {
            return BadRequest(new
            {
                message =
                    "Not başlığı boş olamaz."
            });
        }

        if (title.Length > 220)
        {
            return BadRequest(new
            {
                message =
                    "Not başlığı en fazla 220 karakter olabilir."
            });
        }

        if (
            upload.Document is null ||
            upload.Document.Length == 0
        )
        {
            return BadRequest(new
            {
                message =
                    "Not PDF dosyası boş olamaz."
            });
        }

        var options =
            openAiOptions.Value;

        if (
            upload.Document.Length >
            options.MaxDocumentBytes
        )
        {
            return BadRequest(new
            {
                message =
                    $"Not PDF dosyası en fazla " +
                    $"{options.MaxDocumentBytes / 1024 / 1024} MB olabilir."
            });
        }

        if (
            !string.Equals(
                Path.GetExtension(
                    upload.Document.FileName),
                ".pdf",
                StringComparison.OrdinalIgnoreCase)
        )
        {
            return BadRequest(new
            {
                message =
                    "Not dosyası PDF formatında olmalıdır."
            });
        }

        /*
         * Dosya uzantısının yanı sıra belge yapısı da doğrulanır.
         */
        if (
            !await UploadedPdfValidator.IsValidAsync(
                upload.Document,
                cancellationToken)
        )
        {
            return BadRequest(new
            {
                message =
                    "PDF açılamadı. Geçerli, şifresiz bir PDF yükleyin."
            });
        }

        var noteRequest =
            await accountPartitions.RequestsForStudent(GetUserId())
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    x =>
                        x.Id ==
                        upload.RequestId,
                    cancellationToken);

        if (noteRequest is null)
        {
            return NotFound(new
            {
                message =
                    "Not talebi bulunamadı."
            });
        }

        if (noteRequest.LifecycleStatus != NoteRequestLifecycle.Active || noteRequest.ExpiresAt < NoteRequestExpiry.StartOfDay(DateTimeOffset.UtcNow))
        {
            return Conflict(new
            {
                message = "Talep artık aktif değil. Bu talebe yeni not gönderilemez."
            });
        }

        /*
         * Kullanıcı kendi oluşturduğu talebe
         * satıcı olarak not gönderemez.
         */
        if (
            noteRequest.BuyerId ==
            sellerId.Value
        )
        {
            return Conflict(new
            {
                message =
                    "Kendi not talebinize satıcı olarak not gönderemezsiniz."
            });
        }

        /*
         * Satıcının talepte belirtilen üniversite
         * ve bölüm için aktif öğrenci doğrulaması
         * bulunmalıdır.
         */
        var hasActiveVerification = await HasVerificationAsync(sellerId.Value, noteRequest, cancellationToken);

        if (!hasActiveVerification)
        {
            return StatusCode(
                StatusCodes.Status403Forbidden,
                new
                {
                    message =
                        "Bu talebe not gönderebilmek için ilgili üniversite ve bölümde aktif öğrenci doğrulamanız bulunmalıdır."
                });
        }

        /*
         * Satıcı aynı talep için halen işlemde
         * olan başka bir not gönderimine sahip
         * olamaz.
         */
        var activeStatuses =
            new[]
            {
                NoteSubmissionStatus.Uploaded,
                NoteSubmissionStatus.AiReview,
                NoteSubmissionStatus.ManualReview,
                NoteSubmissionStatus.PdfGeneration,
                NoteSubmissionStatus.PdfGenerating,
                NoteSubmissionStatus.PdfGenerationFailed,
                NoteSubmissionStatus.Approved
            };

        var existingSubmission =
            await accountPartitions.SubmissionsForStudent(GetUserId())
                .AsNoTracking()
                .AnyAsync(
                    x =>
                        x.RequestId ==
                            noteRequest.Id &&

                        x.SellerId ==
                            sellerId.Value &&

                        activeStatuses.Contains(
                            x.Status),
                    cancellationToken);

        if (existingSubmission)
        {
            return Conflict(new
            {
                message =
                    "Bu talep için halen işlemde olan bir not gönderiminiz bulunuyor."
            });
        }

        /*
         * Orijinal satıcı PDF'i private storage
         * alanına kaydedilir.
         */
        var relativePath = NoteOriginalPath.ForAttempt(sellerId.Value, noteRequest.Id, key);
        var committing = false;
        var submission = new NoteSubmission
        {
            RequestId = noteRequest.Id,
            SellerId = sellerId.Value,
            Title = title,
            OriginalBlobPath = "",
            Status = NoteSubmissionStatus.Uploaded
        };

        try
        {
            relativePath = await storage.SaveOriginalAsync(relativePath, upload.Document, cancellationToken);
            submission.OriginalBlobPath = relativePath;

            // Re-check after external I/O, including when the expiry worker is asleep.
            var deadlineCheck = NoteRequestExpiry.StartOfDay(DateTimeOffset.UtcNow);
            var stillActive = await accountPartitions.RequestsForStudent(GetUserId()).AsNoTracking()
                .AnyAsync(x => x.Id == noteRequest.Id &&
                               x.LifecycleStatus == NoteRequestLifecycle.Active &&
                               (x.ExpiresAt == null || x.ExpiresAt >= deadlineCheck), cancellationToken);
            if (!stillActive)
            {
                await TryDeleteDocumentAsync(relativePath);
                return Conflict(new { message = "Talep yükleme sırasında kapatıldı veya beklemeye alındı." });
            }

            // Revalidate the current academic scope
            // after writing the PDF and before persisting
            // the submission and its idempotency record.
            var activeCanonicalVerifications =
                eligibility.ActiveCanonicalFor(
                    sellerId.Value, eligibility.UtcNow);

            var stillEligible =
                await accountPartitions.RequestsForStudent(GetUserId()).AsNoTracking()
                    .AnyAsync(x =>
                        x.Id == noteRequest.Id &&
                        x.UniversityId != null &&
                        x.AcademicUnitId != null &&
                        x.AcademicProgramId != null &&
                        x.UniversityId == noteRequest.UniversityId &&
                        x.AcademicUnitId == noteRequest.AcademicUnitId &&
                        x.AcademicProgramId == noteRequest.AcademicProgramId &&
                        activeCanonicalVerifications.Any(v =>
                            v.UniversityId == x.UniversityId &&
                            v.AcademicUnitId == x.AcademicUnitId &&
                            v.AcademicProgramId == x.AcademicProgramId),
                        cancellationToken);

            if (!stillEligible)
            {
                await TryDeleteDocumentAsync(relativePath);

                return StatusCode(
                    StatusCodes.Status403Forbidden,
                    new
                    {
                        message =
                            "Bu talebe not gönderebilmek için ilgili üniversite ve bölümde aktif öğrenci doğrulamanız bulunmalıdır."
                    });
            }

            db.NoteSubmissions.Add(submission);
            db.NoteSubmissionAttempts.Add(new()
            {
                SellerId = sellerId.Value, RequestId = noteRequest.Id, Key = key,
                SubmissionId = submission.Id
            });
            await db.SaveChangesAsync(cancellationToken);
            committing = true;
            await tx.CommitAsync(CancellationToken.None);
        }
        catch
        {
            // Never delete a file if COMMIT might already have reached PostgreSQL.
            if (!committing) await TryDeleteDocumentAsync(relativePath);
            throw;
        }

        try
        {
            using var enqueueTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            await reviewQueue.EnqueueAsync(submission.Id, enqueueTimeout.Token);
        }
        catch (Exception exception)
        {
            // The committed row and file remain authoritative and recoverable by
            // the worker. Losing a response must never undo a saved submission.
            logger.LogWarning(exception, "Kaydedilen not kuyruğa eklenemedi: {NoteSubmissionId}", submission.Id);
        }

        return Accepted(CreatedResponse(submission));
    }

    private static string?
        GetSafePdfGenerationMessage(
            NoteSubmissionStatus status)
    {
        return status switch
        {
            NoteSubmissionStatus.PdfGeneration =>
                "PDF oluşturma sırasına alındı.",

            NoteSubmissionStatus.PdfGenerating =>
                "PDF oluşturuluyor.",

            NoteSubmissionStatus.PdfGenerationFailed =>
                "PDF oluşturulamadı. Kayıt yönetici incelemesine gönderildi.",

            NoteSubmissionStatus.Approved =>
                "PDF hazır.",

            _ =>
                null
        };
    }
    

    private static NoteSubmissionAiReviewResponse?
        MapAiReview(
            NoteAiReview? review)
    {
        if (review is null)
        {
            return null;
        }

        return new NoteSubmissionAiReviewResponse(
            review.IsTechnicallyValid,
            review.ReadabilityScore,
            review.CourseMatchScore,
            review.DepartmentMatchScore,
            review.ContentCompletenessScore,
            review.OriginalityAndReliabilityScore,
            review.OriginalityRiskScore,
            review.OverallScore,
            review.ConfidenceScore,
            review.Decision.ToString(),
            review.Summary,
            ParseFindings(
                review.FindingsJson),
            review.DetectedCourse,
            review.DetectedDepartment,
            review.ModelName,
            review.PromptVersion,
            review.ReviewedAt);
    }

    private static IReadOnlyList<string>
        ParseFindings(
            string findingsJson)
    {
        if (
            string.IsNullOrWhiteSpace(
                findingsJson)
        )
        {
            return [];
        }

        try
        {
            return
                JsonSerializer.Deserialize<
                    string[]>(findingsJson)
                ??
                [];
        }
        catch (JsonException)
        {
            return [];
        }
    }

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

    private async Task TryDeleteDocumentAsync(
        string relativePath)
    {
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            await storage.DeleteAsync(relativePath, timeout.Token);
        }
        catch (Exception exception)
        {
            logger.LogWarning(
                exception,
                "Not belgesi temizlenemedi. Path: {DocumentPath}",
                relativePath);
        }
    }
}