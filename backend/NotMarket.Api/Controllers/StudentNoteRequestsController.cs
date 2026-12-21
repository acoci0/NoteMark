using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using NotMarket.Api.Contracts;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;
using NotMarket.Api.Services;

namespace NotMarket.Api.Controllers;

[ApiController]
[Route("api/student/note-requests")]
[Authorize(Policy = "StudentOnly")]
[TypeFilter(typeof(NotMarket.Api.Services.StudentPartitionFilter))]
public sealed class StudentNoteRequestsController(
    AppDbContext db,
    NotMarket.Api.Services.AccountPartitionService accountPartitions,
    IStudentEligibilityService eligibility)
    : ControllerBase
{
    private static readonly int[]
        AllowedQuestionCounts =
        [
            10,
            15,
            20,
            25,
            30
        ];

    /*
     * Öğrencinin doğrulanmış üniversite ve
     * bölümleriyle eşleşen açık talepleri
     * listeler.
     *
     * Kullanıcının kendi talepleri gösterilmez.
     *
     * GET /api/student/note-requests/marketplace
     */
    [HttpGet("marketplace")]
    public async Task<
        ActionResult<
            IReadOnlyList<
                MarketplaceNoteRequestResponse>>>
        GetMarketplace(
            [FromQuery] string? priority, CancellationToken cancellationToken)
    {
        var sellerId =
            GetUserId();

        if (sellerId is null)
        {
            return Unauthorized();
        }

        var now =
            DateTimeOffset.UtcNow;

        /*
         * Satıcının yalnızca geçerli ve
         * onaylanmış akademik yetkileri
         * marketplace görünürlüğü sağlar.
         */
        if (!NoteRequestPriorityPolicy.TryParse(priority, out var tier))
            return BadRequest(new { message = "Geçersiz talep önceliği filtresi." });

        var activeVerifications =
            eligibility.ActiveCanonicalFor(sellerId.Value, now);

        var today = NoteRequestExpiry.StartOfDay(now);
        var matchingRequests = await accountPartitions.RequestsForStudent(GetUserId()).AsNoTracking()
            .Where(request => request.BuyerId != sellerId.Value &&
                request.LifecycleStatus == NoteRequestLifecycle.Active &&
                (priority == null || request.Priority == tier) &&
                (request.ExpiresAt == null || request.ExpiresAt >= today) &&
                (request.Topic != null || request.LessonDateFrom != null) &&
                request.ContentType != null &&
                // SV03_CANONICAL_MARKETPLACE
                request.UniversityId != null &&
                request.AcademicUnitId != null &&
                request.AcademicProgramId != null &&
                activeVerifications.Any(v =>
                    v.UniversityId == request.UniversityId &&
                    v.AcademicUnitId == request.AcademicUnitId &&
                    v.AcademicProgramId == request.AcademicProgramId))
            .OrderByDescending(r => r.Priority)
            .ThenByDescending(r => r.CreatedAt).ThenBy(r => r.Id).Take(100)
            .ToListAsync(cancellationToken);

        var requestIds =
            matchingRequests
                .Select(
                    x => x.Id)
                .ToArray();

        /*
         * Aynı satıcının halen aktif bir not
         * gönderimi bulunan talepler belirlenir.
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

        var submittedRequestIds =
            requestIds.Length == 0
                ? new HashSet<Guid>()
                : (
                    await accountPartitions.SubmissionsForStudent(GetUserId())
                        .AsNoTracking()
                        .Where(
                            x =>
                                x.SellerId ==
                                    sellerId.Value &&
                                requestIds.Contains(
                                    x.RequestId) &&
                                activeStatuses.Contains(
                                    x.Status))
                        .Select(
                            x => x.RequestId)
                        .Distinct()
                        .ToListAsync(
                            cancellationToken)
                  ).ToHashSet();

        var response =
            matchingRequests
                .Select(
                    request =>
                        new MarketplaceNoteRequestResponse(
                            request.Id,
                            request.UniversityName,
                            request.DepartmentName,
                            request.CourseName,
                            request.ClassLevel,
                            NoteRequest.DescribeScope(request.Topic, request.LessonDateFrom, request.LessonDateTo),
                            request.ContentType!
                                .Value
                                .ToString(),
                            request.QuestionCount,
                            request.AdditionalNotes,
                            request.SuggestedMinPrice,
                            request.SuggestedMaxPrice,
                            submittedRequestIds.Contains(
                                request.Id),
                            request.CreatedAt,
                            request.LifecycleStatus,
                            request.LessonDateFrom,
                            request.LessonDateTo,
                            request.Priority.ToString(), request.ExpiresAt, request.ExpiredAt, SpotlightUntil(request))
                        {
                            ClosesAt = request.ExpiresAt is { } lastDay
                                ? NoteRequestExpiry.StartOfDay(lastDay, 1) : null
                        })
                .ToArray();

        return Ok(response);
    }

    /*
     * Öğrencinin kendi oluşturduğu
     * not taleplerini listeler.
     *
     * GET /api/student/note-requests/mine
     */
    [HttpGet("mine")]
    public async Task<
        ActionResult<IReadOnlyList<NoteRequestResponse>>>
        GetMine(
            [FromQuery] string? status,
            CancellationToken cancellationToken)
    {
        var buyerId =
            GetUserId();

        if (buyerId is null)
        {
            return Unauthorized();
        }

        if (status is not null &&
            status != NoteRequestLifecycle.Active &&
            status != NoteRequestLifecycle.Paused &&
            status != NoteRequestLifecycle.Closed)
        {
            return BadRequest(new { message = "Geçersiz talep filtresi." });
        }

        await NoteRequestExpiry.CloseDueAsync(db, DateTimeOffset.UtcNow, cancellationToken, buyerId.Value);
        var query = accountPartitions.RequestsForStudent(GetUserId())
            .AsNoTracking()
            .Where(x => x.BuyerId == buyerId.Value &&
                        x.LifecycleStatus != NoteRequestLifecycle.Deleted);

        // NOTMARK_REQUEST_GENIE_V3
        // Bekleyenler yalnızca ayrı sayfada listelenir.
        if (status is null)
        {
            query = query.Where(
                x => x.LifecycleStatus != NoteRequestLifecycle.Paused);
        }
        else
        {
            query = query.Where(x => x.LifecycleStatus == status);
        }

        var requests = await query
            .OrderByDescending(x => x.CreatedAt)
            .Take(200)
            .ToListAsync(cancellationToken);

        var response =
            requests
                .Select(MapResponse)
                .ToArray();

        return Ok(response);
    }

    /*
     * Öğrenci kendi oluşturduğu tek bir
     * talebin ayrıntısını görüntüler.
     *
     * GET /api/student/note-requests/{requestId}
     */
    [HttpGet("{requestId:guid}")]
    public async Task<
        ActionResult<NoteRequestResponse>>
        GetById(
            Guid requestId,
            CancellationToken cancellationToken)
    {
        var buyerId =
            GetUserId();

        if (buyerId is null)
        {
            return Unauthorized();
        }

        await NoteRequestExpiry.CloseDueAsync(db, DateTimeOffset.UtcNow, cancellationToken, buyerId.Value);

        var request =
            await accountPartitions.RequestsForStudent(GetUserId())
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    x =>
                        x.Id == requestId &&
                        x.BuyerId == buyerId.Value &&
                        x.LifecycleStatus != NoteRequestLifecycle.Deleted,
                    cancellationToken);

        if (request is null)
        {
            return NotFound(new
            {
                message =
                    "Not talebi bulunamadı."
            });
        }

        return Ok(
            MapResponse(request));
    }

    /*
     * A request belongs exclusively to its buyer.
     * Legal transitions: Active -> Paused/Closed;
     * Paused -> Active/Closed; Closed is terminal.
     * ExecuteUpdate checks the previous status atomically.
     */
    [HttpPut("{requestId:guid}/lifecycle")]
    public async Task<IActionResult> ChangeLifecycle(
        Guid requestId,
        ChangeNoteRequestLifecycleRequest input,
        CancellationToken cancellationToken)
    {
        var buyerId = GetUserId();
        if (buyerId is null) return Unauthorized();
        if (requestId == Guid.Empty) return BadRequest();

        var target = input.Status?.Trim();
        if (target != NoteRequestLifecycle.Active &&
            target != NoteRequestLifecycle.Paused &&
            target != NoteRequestLifecycle.Closed)
        {
            return BadRequest(new { message = "Geçersiz talep durumu." });
        }

        await NoteRequestExpiry.CloseDueAsync(db, DateTimeOffset.UtcNow, cancellationToken, buyerId.Value);
        var current = await accountPartitions.RequestsForStudent(GetUserId()).AsNoTracking()
            .Where(x => x.Id == requestId && x.BuyerId == buyerId.Value &&
                        x.LifecycleStatus != NoteRequestLifecycle.Deleted)
            .Select(x => x.LifecycleStatus)
            .SingleOrDefaultAsync(cancellationToken);

        if (current is null)
            return NotFound(new { message = "Talep bulunamadı." });

        var allowed =
            current == NoteRequestLifecycle.Active &&
                (target == NoteRequestLifecycle.Paused || target == NoteRequestLifecycle.Closed) ||
            current == NoteRequestLifecycle.Paused &&
                (target == NoteRequestLifecycle.Active || target == NoteRequestLifecycle.Closed);

        if (!allowed)
            return Conflict(new { message = "Bu durum geçişine izin verilmiyor. Listeyi yenileyin." });

        var today = NoteRequestExpiry.StartOfDay(DateTimeOffset.UtcNow);
        var affected = await accountPartitions.RequestsForStudent(GetUserId())
            .Where(x => x.Id == requestId && x.BuyerId == buyerId.Value &&
                        x.LifecycleStatus == current && (x.ExpiresAt == null || x.ExpiresAt >= today))
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(x => x.LifecycleStatus, target!), cancellationToken);

        if (affected != 1)
            return Conflict(new { message = "Talep durumu değişmiş. Listeyi yenileyin." });

        return Ok(new { lifecycleStatus = target });
    }

    /*
     * Soft delete: NoteSubmissions, Orders and Payments are never erased.
     * Users must pause or close active requests before deleting.
     */
    [HttpDelete("{requestId:guid}")]
    public async Task<IActionResult> DeleteRequest(
        Guid requestId,
        CancellationToken cancellationToken)
    {
        var buyerId = GetUserId();
        if (buyerId is null) return Unauthorized();

        var current = await accountPartitions.RequestsForStudent(GetUserId()).AsNoTracking()
            .Where(x => x.Id == requestId && x.BuyerId == buyerId.Value &&
                        x.LifecycleStatus != NoteRequestLifecycle.Deleted)
            .Select(x => x.LifecycleStatus)
            .SingleOrDefaultAsync(cancellationToken);

        if (current is null)
            return NotFound(new { message = "Talep bulunamadı." });

        // Aktif, beklemede ve kapalı talepler silinebilir.
        // Sahiplik ve önceki durum kontrolleri korunur.
        if (current != NoteRequestLifecycle.Active &&
            current != NoteRequestLifecycle.Paused &&
            current != NoteRequestLifecycle.Closed)
            return Conflict(new { message = "Bu talep silinemez." });

        var affected = await accountPartitions.RequestsForStudent(GetUserId())
            .Where(x => x.Id == requestId && x.BuyerId == buyerId.Value &&
                        x.LifecycleStatus == current)
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(x => x.LifecycleStatus, NoteRequestLifecycle.Deleted),
                cancellationToken);

        if (affected != 1)
            return Conflict(new { message = "Talep değişmiş. Listeyi yenileyin." });

        return NoContent();
    }

    /*
     * Yeni bir not talebi oluşturur.
     *
     * POST /api/student/note-requests
     */
    [HttpPost]
    public async Task<
        ActionResult<NoteRequestResponse>>
        Create(
            CreateNoteRequestRequest request,
            CancellationToken cancellationToken)
    {
        var buyerId =
            GetUserId();

        if (buyerId is null)
        {
            return Unauthorized();
        }

        var buyerIsActive =
            await accountPartitions.UsersForStudent(GetUserId())
                .AsNoTracking()
                .AnyAsync(
                    x =>
                        x.Id ==
                            buyerId.Value &&
                        x.Status ==
                            AccountStatus.Active,
                    cancellationToken);

        if (!buyerIsActive)
        {
            return Forbid();
        }

        if (
            request.VerificationId ==
            Guid.Empty
        )
        {
            return BadRequest(new
            {
                message =
                    "Öğrenci doğrulaması seçilmelidir."
            });
        }

        if (
            request.ClassLevel < 1 ||
            request.ClassLevel > 6
        )
        {
            return BadRequest(new
            {
                message =
                    "Sınıf seviyesi 1 ile 6 arasında olmalıdır."
            });
        }

        var courseName =
            request.CourseName?.Trim() ??
            string.Empty;

        if (
            string.IsNullOrWhiteSpace(
                courseName) ||
            courseName.Length > 180
        )
        {
            return BadRequest(new
            {
                message =
                    "Ders adı 1-180 karakter arasında olmalıdır."
            });
        }

        var topic = request.Topic?.Trim();
        var from = request.LessonDateFrom;
        var to = request.LessonDateTo;
        var hasTopic = !string.IsNullOrWhiteSpace(topic);
        if (hasTopic == from.HasValue || (!from.HasValue && to.HasValue))
        {
            return BadRequest(new { message = "Konu ya da ders tarihi seçin; ikisini birlikte seçemezsiniz." });
        }
        if (topic?.Length > 180)
        {
            return BadRequest(new { message = "Ders konusu en fazla 180 karakter olabilir." });
        }
        if (to.HasValue && to <= from)
        {
            return BadRequest(new { message = "Bitiş tarihi başlangıçtan sonra olmalıdır. Aynı gün için Tek gün seçin." });
        }

        if (
            !Enum.TryParse<
                NoteRequestContentType>(
                    request.ContentType,
                    ignoreCase: true,
                    out var contentType) ||
            !Enum.IsDefined(
                contentType)
        )
        {
            return BadRequest(new
            {
                message =
                    "Geçerli içerik türleri: NoteOnly, DetailedSummary ve StudyQuestions."
            });
        }

        int? questionCount =
            request.QuestionCount;

        if (
            contentType ==
            NoteRequestContentType
                .StudyQuestions
        )
        {
            if (
                !questionCount.HasValue ||
                !AllowedQuestionCounts.Contains(
                    questionCount.Value)
            )
            {
                return BadRequest(new
                {
                    message =
                        "Çalışma soruları için soru sayısı 10, 15, 20, 25 veya 30 olmalıdır."
                });
            }
        }
        else
        {
            if (questionCount.HasValue)
            {
                return BadRequest(new
                {
                    message =
                        "Soru sayısı yalnızca çalışma soruları seçildiğinde kullanılabilir."
                });
            }

            questionCount =
                null;
        }

        var additionalNotes =
            string.IsNullOrWhiteSpace(
                request.AdditionalNotes)
                ? null
                : request
                    .AdditionalNotes
                    .Trim();

        if (
            additionalNotes is not null &&
            additionalNotes.Length > 600
        )
        {
            return BadRequest(new
            {
                message =
                    "Ek açıklama en fazla 600 karakter olabilir."
            });
        }

        var now =
            DateTimeOffset.UtcNow;

        /*
         * Üniversite ve bölüm bilgileri
         * istemciden serbest metin olarak alınmaz.
         *
         * Kullanıcının onaylanmış öğrenci
         * doğrulamasından elde edilir.
         */
        var verification =
            await eligibility.FindOwnedActiveAsync(
                buyerId.Value,
                request.VerificationId,
                now,
                cancellationToken);

        // SV03_CANONICAL_REQUEST_CREATION
        // Academic identity is derived from the selected
        // owned and active verification, never from client input.
        if (verification is null ||
            !await eligibility.HasCanonicalMatchAsync(
                buyerId.Value,
                new AcademicEligibilityScope(
                    verification.UniversityId.GetValueOrDefault(),
                    verification.AcademicUnitId.GetValueOrDefault(),
                    verification.AcademicProgramId.GetValueOrDefault()),
                now,
                cancellationToken))
        {
            return StatusCode(
                StatusCodes.Status403Forbidden,
                new
                {
                    message =
                        "Bu talep için geçerli ve onaylanmış bir öğrenci doğrulaması bulunamadı."
                });
        }

        if (!NoteRequestPriorityPolicy.TryParse(request.Priority, out var priority))
            return BadRequest(new { message = "Geçersiz talep önceliği." });

        var policy = NoteRequestPriorityPolicy.For(priority);
        var priceRange = CalculatePrice(contentType, questionCount, priority);
        /*
         * CriteriaJson, mevcut AI değerlendirme
         * pipeline'ıyla geriye dönük uyumluluk
         * amacıyla korunur.
         */
        var criteriaJson =
            JsonSerializer.Serialize(
                new
                {
                    scope = from is null ? "Topic" : to is null ? "SingleLessonDate" : "LessonDateRange",
                    topic = hasTopic ? topic : null,
                    lessonDateFrom = from,
                    lessonDateTo = to,
                    dateRangeInclusive = to.HasValue,
                    contentType =
                        contentType.ToString(),
                    questionCount,
                    additionalNotes
                });

        var noteRequest =
            new NoteRequest
            {
                BuyerId =
                    buyerId.Value,

                UniversityId =
                    verification.UniversityId,

                AcademicUnitId =
                    verification.AcademicUnitId,

                AcademicProgramId =
                    verification.AcademicProgramId,

                UniversityName =
                    verification
                        .UniversityName,

                DepartmentName =
                    verification
                        .DepartmentName,

                CourseName =
                    courseName,

                ClassLevel =
                    request.ClassLevel,

                Topic = hasTopic ? topic : null,
                LessonDateFrom = from,
                LessonDateTo = to,

                ContentType =
                    contentType,

                QuestionCount =
                    questionCount,

                AdditionalNotes =
                    additionalNotes,

                CriteriaJson =
                    criteriaJson,

                SuggestedMinPrice =
                    priceRange.Min,

                SuggestedMaxPrice =
                    priceRange.Max,

                Priority = priority,
                ExpiresAt = now.AddDays(policy.Days),
                CreatedAt =
                    now
            };

        db.NoteRequests.Add(
            noteRequest);

        await db.SaveChangesAsync(
            cancellationToken);

        var response =
            MapResponse(
                noteRequest);

        return CreatedAtAction(
            nameof(GetById),
            new
            {
                requestId =
                    noteRequest.Id
            },
            response);
    }

    [HttpGet("quote")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public IActionResult Quote([FromQuery] string contentType, [FromQuery] int? questionCount,
        [FromQuery] string? priority)
    {
        if (GetUserId() is null) return Unauthorized();
        if (!Enum.TryParse<NoteRequestContentType>(contentType, true, out var type) || !Enum.IsDefined(type) ||
            (type == NoteRequestContentType.StudyQuestions
                ? !questionCount.HasValue || !AllowedQuestionCounts.Contains(questionCount.Value)
                : questionCount.HasValue) ||
            !NoteRequestPriorityPolicy.TryParse(priority, out var tier))
            return BadRequest(new { message = "Geçersiz fiyatlandırma seçimi." });

        var price = CalculatePrice(type, questionCount, tier);
        var policy = NoteRequestPriorityPolicy.For(tier);
        return Ok(new { price.Min, price.Max, policy.Multiplier, durationDays = policy.Days });
    }

    private static (decimal Min, decimal Max) CalculatePrice(
        NoteRequestContentType type, int? questionCount, NoteRequestPriority priority)
    {
        var priorityMultiplier = NoteRequestPriorityPolicy.For(priority).Multiplier;
        var (baseMin, baseMax) = type == NoteRequestContentType.DetailedSummary ? (100m, 150m) : (90m, 140m);
        var questionMultiplier = type != NoteRequestContentType.StudyQuestions ? 1m : questionCount switch
        {
            10 => 1m, 15 => 1.10m, 20 => 1.20m, 25 => 1.30m, 30 => 1.40m,
            _ => throw new InvalidOperationException("Geçersiz soru sayısı.")
        };
        return (
            decimal.Round(baseMin * questionMultiplier * priorityMultiplier, 2, MidpointRounding.AwayFromZero),
            decimal.Round(baseMax * questionMultiplier * priorityMultiplier, 2, MidpointRounding.AwayFromZero));
    }

    private static DateTimeOffset? SpotlightUntil(NoteRequest request) =>
        request.Priority == NoteRequestPriority.Priority
            ? request.ExpiresAt
            : null;

    private static NoteRequestResponse
        MapResponse(
            NoteRequest request)
    {
        return new NoteRequestResponse(
            request.Id,
            request.UniversityName,
            request.DepartmentName,
            request.CourseName,
            request.ClassLevel,
            NoteRequest.DescribeScope(request.Topic, request.LessonDateFrom, request.LessonDateTo),
            request.ContentType?
                .ToString() ??
                "Legacy",
            request.QuestionCount,
            request.AdditionalNotes,
            request.SuggestedMinPrice,
            request.SuggestedMaxPrice,
            request.CreatedAt,
            request.LifecycleStatus,
            request.LessonDateFrom,
            request.LessonDateTo, request.Priority.ToString(), request.ExpiresAt, request.ExpiredAt, SpotlightUntil(request));
    }

    private Guid? GetUserId()
    {
        var value =
            User.FindFirstValue(
                ClaimTypes.NameIdentifier);

        return Guid.TryParse(
            value,
            out var userId)
                ? userId
                : null;
    }
}
