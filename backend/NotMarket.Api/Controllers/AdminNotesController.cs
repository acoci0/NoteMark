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
[Route("api/admin/notes")]
[Authorize(Policy = "AdminOnly")]
public sealed class AdminNotesController(
    AppDbContext db,
    IAuditService auditService,
    INotePdfGenerationQueue pdfGenerationQueue,
    INoteDocumentStorage storage,
    AdminPdfAttemptService pdfAttempts)
    : ControllerBase
{
    /*
     * Admin incelemesindeki notları listeler.
     *
     * GET /api/admin/notes
     */
    [HttpGet]
    public async Task<
        ActionResult<
            IReadOnlyList<AdminNoteSubmissionDto>>>
        Get(
            [FromQuery]
            NoteSubmissionStatus? status,
            CancellationToken cancellationToken)
    {
        var query =
            db.NoteSubmissions
                .AsNoTracking()
                .Include(
                    x => x.Seller)
                .Include(
                    x => x.Request)
                .AsQueryable();

        if (status is not null)
        {
            query =
                query.Where(
                    x =>
                        x.Status ==
                        status);
        }

        var items =
            await query
                .OrderByDescending(
                    x => x.CreatedAt)
                .Select(
                    x =>
                        new AdminNoteSubmissionDto(
                            x.Id,
                            x.Title,
                            x.Seller.DisplayName,
                            x.Request.UniversityName,
                            x.Request.DepartmentName,
                            x.Request.CourseName,
                            x.MatchScore,
                            x.ReadabilityScore,
                            x.OriginalityRiskScore,
                            x.Request.SuggestedMinPrice,
                            x.Request.SuggestedMaxPrice,
                            x.SalePrice,
                            x.Status.ToString(),
                            x.GeneratedPdfBlobPath,
                            x.PdfGenerationAttemptCount,
                            x.PdfGenerationError,
                            x.PdfGeneratedAt,
                            x.PdfGenerationModelName,
                            x.PdfConversionPromptVersion,
                            x.PdfTemplateVersion,
                            x.PdfCompilerName,
                            x.CreatedAt))
                .ToListAsync(
                    cancellationToken);

        return Ok(
            items);
    }

    /*
     * Admin öğrencinin yüklediği orijinal PDF dosyasını
     * güvenli şekilde görüntüler.
     *
     * GET:
     * /api/admin/notes/{submissionId}/original-document
     */
    [HttpGet(
        "{submissionId:guid}/original-document")]
    public async Task<IActionResult>
        GetOriginalDocument(
            Guid submissionId,
            CancellationToken cancellationToken)
    {
        var submission =
            await db.NoteSubmissions
                .AsNoTracking()
                .Where(
                    x =>
                        x.Id ==
                        submissionId)
                .Select(
                    x => new
                    {
                        x.Id,
                        x.OriginalBlobPath
                    })
                .SingleOrDefaultAsync(
                    cancellationToken);

        if (submission is null)
        {
            return NotFound(new
            {
                message =
                    "Not kaydı bulunamadı."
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
                    "Bu not için orijinal PDF dosyası bulunmuyor."
            });
        }

        var stream =
            await storage.OpenReadAsync(
                submission.OriginalBlobPath,
                cancellationToken);

        if (stream is null)
        {
            return NotFound(new
            {
                message =
                    "Orijinal PDF dosyası storage alanında bulunamadı."
            });
        }

        return File(
            stream,
            "application/pdf",
            $"notmark-original-{submission.Id:N}.pdf",
            enableRangeProcessing:
                true);
    }


    /*
     * Admin tek bir not gönderiminin ayrıntılarını,
     * talep bilgisini ve son AI incelemesini getirir.
     *
     * GET /api/admin/notes/{submissionId}
     */
    [HttpGet("{submissionId:guid}")]
    public async Task<ActionResult<AdminNoteDetailDto>>
        GetById(
            Guid submissionId,
            CancellationToken cancellationToken)
    {
        var submission =
            await db.NoteSubmissions
                .AsNoTracking()
                .Include(x => x.Seller)
                .Include(x => x.Request)
                .Include(x => x.AiReviews)
                .SingleOrDefaultAsync(
                    x => x.Id == submissionId,
                    cancellationToken);

        if (submission is null)
        {
            return NotFound(new
            {
                message = "Not kaydı bulunamadı."
            });
        }

        var latestReview =
            submission.AiReviews
                .OrderByDescending(
                    x => x.ReviewedAt)
                .FirstOrDefault();

        AdminNoteAiReviewDto? aiReview =
            null;

        if (latestReview is not null)
        {
            aiReview =
                new AdminNoteAiReviewDto(
                    latestReview.IsTechnicallyValid,
                    latestReview.ReadabilityScore,
                    latestReview.CourseMatchScore,
                    latestReview.DepartmentMatchScore,
                    latestReview.ContentCompletenessScore,
                    latestReview.OriginalityAndReliabilityScore,
                    latestReview.OriginalityRiskScore,
                    latestReview.OverallScore,
                    latestReview.ConfidenceScore,
                    latestReview.Decision.ToString(),
                    latestReview.Summary,
                    ParseFindings(
                        latestReview.FindingsJson),
                    latestReview.DetectedCourse,
                    latestReview.DetectedDepartment,
                    latestReview.ModelName,
                    latestReview.PromptVersion,
                    latestReview.ReviewedAt);
        }

        var response =
            new AdminNoteDetailDto(
                submission.Id,
                submission.RequestId,
                submission.Title,
                submission.Seller.DisplayName,
                submission.Request.UniversityName,
                submission.Request.DepartmentName,
                submission.Request.CourseName,
                submission.Request.ClassLevel,
                submission.Request.CriteriaJson,
                submission.Request.SuggestedMinPrice,
                submission.Request.SuggestedMaxPrice,
                submission.SalePrice,
                submission.Status.ToString(),
                submission.ReviewNote,
                submission.ReviewedAt,
                !string.IsNullOrWhiteSpace(
                    submission.GeneratedPdfBlobPath),
                submission.PdfGenerationAttemptCount,
                submission.PdfGenerationError,
                submission.PdfGeneratedAt,
                submission.PdfGenerationModelName,
                submission.PdfConversionPromptVersion,
                submission.PdfTemplateVersion,
                submission.PdfCompilerName,
                aiReview,
                submission.CreatedAt);

        return Ok(response);
    }

    /*
    * Admin oluşturulmuş PDF dosyasını indirir.
    *
    * GET:
    * /api/admin/notes/{submissionId}/generated-document
    */
    [HttpGet(
        "{submissionId:guid}/generated-document")]
    public async Task<IActionResult>
        GetGeneratedDocument(
            Guid submissionId,
            CancellationToken cancellationToken)
    {
        var submission =
            await db.NoteSubmissions
                .AsNoTracking()
                .Where(
                    x =>
                        x.Id ==
                            submissionId)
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
                    "Not kaydı bulunamadı."
            });
        }

        if (
            string.IsNullOrWhiteSpace(
                submission.GeneratedPdfBlobPath)
        )
        {
            return Conflict(new
            {
                message =
                    "Bu not için oluşturulmuş PDF dosyası bulunmuyor."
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
                    "Oluşturulmuş PDF dosyası storage alanında bulunamadı."
            });
        }

        return File(
            stream,
            "application/pdf",
            $"notmark-{submission.Id:N}.pdf",
            enableRangeProcessing:
                true);
    }

    /*
     * Admin manuel incelemedeki notu
     * onaylar veya reddeder.
     *
     * Onay:
     * ManualReview → PdfGeneration
     *
     * Ret:
     * ManualReview → Rejected
     *
     * POST:
     * /api/admin/notes/{submissionId}/decision
     */
    [HttpPost("{submissionId:guid}/decision")]
    public async Task<IActionResult> Decide(
        Guid submissionId,
        NoteReviewDecisionRequest request,
        CancellationToken cancellationToken)
    {
        var adminId =
            GetAdminId();

        if (adminId is null)
        {
            return Unauthorized();
        }

        var submission =
            await db.NoteSubmissions
                .Include(
                    x => x.Request)
                .SingleOrDefaultAsync(
                    x =>
                        x.Id ==
                            submissionId,
                    cancellationToken);

        if (submission is null)
        {
            return NotFound(new
            {
                message =
                    "Not kaydı bulunamadı."
            });
        }

        if (
            submission.Status !=
            NoteSubmissionStatus.ManualReview
        )
        {
            return Conflict(new
            {
                message =
                    "Yalnızca manuel inceleme bekleyen notlar için karar verilebilir."
            });
        }

        if (
            !request.Approve &&
            string.IsNullOrWhiteSpace(
                request.ReviewNote)
        )
        {
            return BadRequest(new
            {
                message =
                    "Ret işlemi için gerekçe zorunludur."
            });
        }

        if (request.Approve)
        {
            if (
                request.SalePrice is null ||
                request.SalePrice <= 0
            )
            {
                return BadRequest(new
                {
                    message =
                        "Onay işlemi için geçerli bir satış fiyatı zorunludur."
                });
            }

            if (
                request.SalePrice <
                    submission.Request
                        .SuggestedMinPrice ||
                request.SalePrice >
                    submission.Request
                        .SuggestedMaxPrice
            )
            {
                return BadRequest(new
                {
                    message =
                        "Satış fiyatı önerilen fiyat aralığında olmalıdır.",

                    suggestedMinPrice =
                        submission.Request
                            .SuggestedMinPrice,

                    suggestedMaxPrice =
                        submission.Request
                            .SuggestedMaxPrice
                });
            }
        }

        submission.Status =
            request.Approve
                ? NoteSubmissionStatus
                    .PdfGeneration
                : NoteSubmissionStatus
                    .Rejected;

        submission.SalePrice =
            request.Approve
                ? decimal.Round(
                    request.SalePrice!.Value,
                    2,
                    MidpointRounding
                        .AwayFromZero)
                : null;

        submission.ReviewNote =
            string.IsNullOrWhiteSpace(
                request.ReviewNote)
                ? null
                : request.ReviewNote.Trim();

        submission.ReviewedByUserId =
            adminId.Value;

        submission.ReviewedAt =
            DateTimeOffset.UtcNow;

        submission.PdfGenerationError =
            null;

        await db.SaveChangesAsync(
            cancellationToken);

        /*
         * Admin onayında PDF üretimi
         * arka plan kuyruğuna gönderilir.
         */
        if (request.Approve)
        {
            using var enqueueTimeout =
                new CancellationTokenSource(
                    TimeSpan.FromSeconds(10));

            await pdfGenerationQueue
                .EnqueueAsync(
                    submission.Id,
                    enqueueTimeout.Token);
        }

        await auditService.WriteAsync(
            adminId.Value,
            request.Approve
                ? "NOTE_PDF_GENERATION_REQUESTED"
                : "NOTE_REJECTED",
            nameof(NoteSubmission),
            submission.Id.ToString(),
            new
            {
                submission.ReviewNote,
                submission.SalePrice,

                Status =
                    submission.Status
                        .ToString(),

                SuggestedMinPrice =
                    submission.Request
                        .SuggestedMinPrice,

                SuggestedMaxPrice =
                    submission.Request
                        .SuggestedMaxPrice
            },
            cancellationToken);

        if (request.Approve)
        {
            return Accepted(new
            {
                submissionId =
                    submission.Id,

                status =
                    NoteSubmissionStatus
                        .PdfGeneration
                        .ToString(),

                message =
                    "Not onaylandı ve PDF üretim kuyruğuna gönderildi."
            });
        }

        return NoContent();
    }

    /*
     * Başarısız PDF üretimini yeniden dener
     * veya daha önce oluşturulmuş PDF'i güncel
     * şablonla yeniden üretir.
     *
     * Mevcut oluşturulmuş PDF, yeni PDF başarıyla
     * kaydedilene kadar korunur.
     *
     * POST:
     * /api/admin/notes/{submissionId}/retry-pdf-generation
     */
    [HttpPost("{submissionId:guid}/retry-pdf-generation")]
    public async Task<IActionResult> RetryPdfGeneration(
        Guid submissionId,
        CancellationToken cancellationToken)
    {
        var adminId = GetAdminId();

        if (adminId is null)
            return Unauthorized();

        Guid key;

        if (Request.Headers.TryGetValue(
            "Idempotency-Key", out var header))
        {
            if (header.Count != 1
                || !Guid.TryParse(header.ToString(), out key)
                || key == Guid.Empty)
            {
                return BadRequest(new
                {
                    message = "Geçersiz işlem anahtarı."
                });
            }
        }
        else
        {
            // Legacy frontend compatibility.
            key = Guid.NewGuid();
        }

        var decision = await pdfAttempts.StartAsync(
            submissionId, key, cancellationToken);

        if (decision.Outcome == "not_found")
            return NotFound(new
            {
                message = "Not kaydı bulunamadı."
            });

        var attempt = decision.Attempt!;

        if (decision.Outcome is "invalid_status" or "active_conflict")
        {
            var currentStatus = await db.NoteSubmissions
                .AsNoTracking()
                .Where(x => x.Id == submissionId)
                .Select(x => x.Status)
                .SingleAsync(cancellationToken);

            return Conflict(new
            {
                submissionId,
                attemptId = attempt.Id,
                idempotencyKey = attempt.IdempotencyKey,
                attemptStatus = AttemptState(attempt.Status),
                errorCode = attempt.ErrorCode,
                currentStatus = currentStatus.ToString(),
                message = decision.Outcome == "active_conflict"
                    ? "Bu not için aktif bir PDF üretimi var."
                    : "Not PDF üretimine uygun durumda değil."
            });
        }

        if (decision.Outcome == "created")
        {
            await auditService.WriteAsync(
                adminId.Value,
                "NOTE_PDF_GENERATION_REQUESTED",
                nameof(NoteSubmission),
                submissionId.ToString(),
                new
                {
                    AttemptId = attempt.Id,
                    IdempotencyKey = key
                },
                cancellationToken);
        }

        var response = new
        {
            submissionId,
            attemptId = attempt.Id,
            idempotencyKey = attempt.IdempotencyKey,
            status = attempt.Status switch
            {
                PdfGenerationAttemptStatus.Completed => "Approved",
                PdfGenerationAttemptStatus.Failed => "PdfGenerationFailed",
                PdfGenerationAttemptStatus.Running => "PdfGenerating",
                _ => "PdfGeneration"
            },
            attemptStatus = AttemptState(attempt.Status),
            message = "PDF üretim denemesi kaydedildi."
        };

        return attempt.Status is
            PdfGenerationAttemptStatus.Completed
            or PdfGenerationAttemptStatus.Failed
            ? Ok(response)
            : Accepted(response);
    }

    [HttpGet("{submissionId:guid}/pdf-generation-attempts/{key:guid}")]
    public async Task<IActionResult> GetPdfGenerationAttempt(
        Guid submissionId,
        Guid key,
        CancellationToken cancellationToken)
    {
        if (GetAdminId() is null)
            return Unauthorized();

        Response.Headers["Cache-Control"] = "no-store";

        var exists = await db.NoteSubmissions
            .AnyAsync(x => x.Id == submissionId, cancellationToken);

        if (!exists)
            return NotFound();

        var attempt = await pdfAttempts.FindAsync(
            submissionId, key, cancellationToken);

        if (attempt is null)
            return Ok(new
            {
                submissionId,
                idempotencyKey = key,
                attemptStatus = "unknown"
            });

        return Ok(new
        {
            submissionId,
            attemptId = attempt.Id,
            idempotencyKey = attempt.IdempotencyKey,
            attemptStatus = AttemptState(attempt.Status),
            attempt.CreatedAt,
            attempt.StartedAt,
            attempt.CompletedAt,
            attempt.ErrorCode
        });
    }

    private static string AttemptState(
        PdfGenerationAttemptStatus status) => status switch
    {
        PdfGenerationAttemptStatus.Queued => "queued",
        PdfGenerationAttemptStatus.Running => "running",
        PdfGenerationAttemptStatus.Completed => "completed",
        PdfGenerationAttemptStatus.Failed => "failed",
        _ => "unknown"
    };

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
                JsonSerializer.Deserialize<string[]>(
                    findingsJson)
                ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }

        private Guid? GetAdminId()
    {
        var value =
            User.FindFirstValue(
                ClaimTypes.NameIdentifier);

        return Guid.TryParse(
            value,
            out var adminId)
                ? adminId
                : null;
    }
}