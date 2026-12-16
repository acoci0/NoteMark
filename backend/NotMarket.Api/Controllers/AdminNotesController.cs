using System.Globalization;
using System.Security.Cryptography;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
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
    AdminPdfAttemptService pdfAttempts,
    PdfAttemptLease pdfAttemptLease)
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

        if (!TryReadKey(out var key))
            return BadRequest(new { message = "Geçersiz işlem anahtarı." });
        if (key.HasValue && !request.Approve)
            return BadRequest(new { message = "İşlem anahtarı yalnızca onay için kullanılabilir." });
        if (key.HasValue && !db.Database.IsNpgsql())
            return StatusCode(StatusCodes.Status503ServiceUnavailable);

        var approvalHash = key.HasValue ? FingerprintApproval(request) : null;
        await using var tx = db.Database.IsNpgsql()
            ? await db.Database.BeginTransactionAsync(cancellationToken) : null;
        if (tx is not null)
            await pdfAttemptLease.LockSubmissionAsync(submissionId, cancellationToken);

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

        if (key is Guid supplied)
        {
            var existing = await pdfAttempts.FindAsync(submissionId, supplied, cancellationToken);
            if (existing is not null)
            {
                if (!string.Equals(existing.ApprovalPayloadHash, approvalHash, StringComparison.Ordinal))
                    return IdempotencyMismatch();
                return ApprovalResponse(submissionId, existing);
            }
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

        NotePdfGenerationAttempt? approval = null;
        if (request.Approve && tx is not null)
        {
            approval = new NotePdfGenerationAttempt
            {
                SubmissionId = submissionId,
                IdempotencyKey = key ?? Guid.NewGuid(),
                ApprovalPayloadHash = approvalHash,
                Status = PdfGenerationAttemptStatus.Queued,
                CreatedAt = DateTimeOffset.UtcNow
            };
            db.NotePdfGenerationAttempts.Add(approval);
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

        if (tx is not null)
            await tx.CommitAsync(CancellationToken.None);

        if (request.Approve)
        {
            // The queue is a wake-up hint; durable PostgreSQL state is authoritative
            // and the worker scanner will recover if this request is interrupted.
            using var enqueueTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            await pdfGenerationQueue.EnqueueAsync(submission.Id, enqueueTimeout.Token);

            if (key.HasValue)
                return ApprovalResponse(submissionId, approval!);

            return Accepted(new
            {
                submissionId,
                status = NoteSubmissionStatus.PdfGeneration.ToString(),
                message = "Not onaylandı ve PDF üretim kuyruğuna gönderildi."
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
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] JsonElement? body,
        CancellationToken cancellationToken)
    {
        var adminId = GetAdminId();

        if (adminId is null)
            return Unauthorized();

        if (!TryReadKey(out var requestedKey))
            return BadRequest(new { message = "Geçersiz işlem anahtarı." });

        // Retry has no semantic payload. Legacy callers can omit it or use {}.
        if (body is JsonElement json &&
            (json.ValueKind != JsonValueKind.Object || json.EnumerateObject().Any()))
            return BadRequest(new { errorCode = "invalid_retry_payload" });

        var key = requestedKey ?? Guid.NewGuid();
        var decision = await pdfAttempts.StartAsync(
            submissionId, key, cancellationToken);

        if (decision.Outcome == "not_found")
            return NotFound(new
            {
                message = "Not kaydı bulunamadı."
            });

        if (decision.Outcome == "idempotency_mismatch")
            return IdempotencyMismatch();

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
                activeAttemptId = attempt.ConflictingAttemptId,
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
                attemptStatus = "unknown",
                safeReplaySupported = true
            });

        return Ok(new
        {
            submissionId,
            attemptId = attempt.Id,
            idempotencyKey = attempt.IdempotencyKey,
            attemptStatus = AttemptState(attempt.Status),
            approvalStatus = attempt.ApprovalPayloadHash is not null ? "approved" : null,
            attempt.CreatedAt,
            activeAttemptId = attempt.ConflictingAttemptId,
            safeReplaySupported = true,
            attempt.StartedAt,
            attempt.CompletedAt,
            attempt.ErrorCode
        });
    }

    // The route is protected by AdminOnly, binds the identity to the requested
    // submission and never returns the operation's replay key.
    [HttpGet("{submissionId:guid}/pdf-generation-attempts/by-id/{attemptId:guid}")]
    public async Task<IActionResult> GetPdfGenerationAttemptById(
        Guid submissionId,
        Guid attemptId,
        CancellationToken cancellationToken)
    {
        if (GetAdminId() is null)
            return Unauthorized();
        Response.Headers["Cache-Control"] = "no-store";

        var status = await db.NotePdfGenerationAttempts.AsNoTracking()
            .Where(x => x.SubmissionId == submissionId && x.Id == attemptId)
            .Select(x => new { x.Status, x.ErrorCode, x.CompletedAt, x.ApprovalPayloadHash })
            .SingleOrDefaultAsync(cancellationToken);
        if (status is null)
            return NotFound();

        return Ok(new
        {
            submissionId,
            attemptId,
            attemptStatus = AttemptState(status.Status),
            approvalStatus = status.ApprovalPayloadHash is not null ? "approved" : null,
            status.CompletedAt,
            status.ErrorCode
        });
    }

    private bool TryReadKey(out Guid? key)
    {
        key = null;
        if (!Request.Headers.TryGetValue("Idempotency-Key", out var header))
            return true;
        if (header.Count != 1 || !Guid.TryParse(header.ToString(), out var value) || value == Guid.Empty)
            return false;
        key = value;
        return true;
    }

    private static string FingerprintApproval(NoteReviewDecisionRequest request)
    {
        var normalized = JsonSerializer.SerializeToUtf8Bytes(new
        {
            reviewNote = string.IsNullOrWhiteSpace(request.ReviewNote) ? null : request.ReviewNote.Trim(),
            salePrice = request.SalePrice?.ToString("G29", CultureInfo.InvariantCulture)
        });
        return Convert.ToHexString(SHA256.HashData(normalized));
    }

    private IActionResult IdempotencyMismatch() => Conflict(new
    {
        errorCode = "idempotency_payload_mismatch",
        message = "Bu işlem anahtarı farklı bir işlem için kullanıldı."
    });

    private IActionResult ApprovalResponse(Guid submissionId, NotePdfGenerationAttempt attempt)
    {
        var response = new
        {
            submissionId,
            attemptId = attempt.Id,
            idempotencyKey = attempt.IdempotencyKey,
            approvalStatus = "approved",
            attemptStatus = AttemptState(attempt.Status),
            status = attempt.Status switch
            {
                PdfGenerationAttemptStatus.Completed => "Approved",
                PdfGenerationAttemptStatus.Failed => "PdfGenerationFailed",
                PdfGenerationAttemptStatus.Running => "PdfGenerating",
                _ => "PdfGeneration"
            }
        };
        return attempt.Status is PdfGenerationAttemptStatus.Completed or PdfGenerationAttemptStatus.Failed
            ? Ok(response) : Accepted(response);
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