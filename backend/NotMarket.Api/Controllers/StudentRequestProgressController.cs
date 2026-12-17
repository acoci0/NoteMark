using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;
using NotMarket.Api.Services;
using UglyToad.PdfPig;
using System.Text.Json;
using UglyToad.PdfPig.Writer;

namespace NotMarket.Api.Controllers;

[ApiController]
[Route("api/student/note-requests")]
[Authorize(Policy = "StudentOnly")]
[TypeFilter(typeof(NotMarket.Api.Services.StudentPartitionFilter))]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class StudentRequestProgressController(
    AppDbContext db,
    NotMarket.Api.Services.AccountPartitionService accountPartitions, INoteDocumentStorage storage, ILogger<StudentRequestProgressController> logger,
    IStudentEligibilityService eligibility) : ControllerBase
{
    private const int MaxPdfBytes = 15 * 1024 * 1024;
    // Bound PDF parsing concurrency on the small App Service instance.
    private static readonly SemaphoreSlim PreviewSlots = new(2);
    private static readonly NoteSubmissionStatus[] InReview =
    [
        NoteSubmissionStatus.Uploaded, NoteSubmissionStatus.AiReview,
        NoteSubmissionStatus.ManualReview, NoteSubmissionStatus.PdfGeneration,
        NoteSubmissionStatus.PdfGenerating
    ];

    private IQueryable<NoteSubmission> ReadyNotes =>
        accountPartitions.SubmissionsForStudent(BuyerId).AsNoTracking().Where(n =>
            n.Status == NoteSubmissionStatus.Approved && n.SalePrice > 0 &&
            n.PdfGeneratedAt != null && n.GeneratedPdfBlobPath != null &&
            n.GeneratedPdfBlobPath.Trim() != "" && n.Seller.Status == AccountStatus.Active);

    private IQueryable<NoteRequest> OwnedRequests(Guid buyer) =>
        accountPartitions.RequestsForStudent(BuyerId).AsNoTracking().Where(r =>
            r.BuyerId == buyer && r.LifecycleStatus != NoteRequestLifecycle.Deleted &&
            accountPartitions.UsersForStudent(BuyerId).Any(u => u.Id == buyer && u.Status == AccountStatus.Active));

    private Guid? BuyerId => Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : null;

    [HttpGet("progress")]
    public async Task<IActionResult> Progress([FromQuery] Guid? requestId, CancellationToken ct)
    {
        if (BuyerId is not { } buyer) return Unauthorized();
        var ready = ReadyNotes;
        await NoteRequestExpiry.CloseDueAsync(db, DateTimeOffset.UtcNow, ct, buyer);
        var owned = OwnedRequests(buyer);
        if (requestId is { } id)
            owned = owned.Where(r => r.Id == id);
        else
        {
            var cutoff = DateTimeOffset.UtcNow.AddDays(-60);
            owned = owned.OrderByDescending(r => r.Submissions.Where(n =>
                n.Seller.Role == UserRole.Student &&
                n.Seller.IsTestAccount != null &&
                db.Users.Any(u =>
                    u.Id == r.BuyerId &&
                    u.Role == UserRole.Student &&
                    u.IsTestAccount == n.Seller.IsTestAccount)).Any(n =>
                    n.CreatedAt >= cutoff || n.PdfGeneratedAt >= cutoff))
                .ThenByDescending(r => r.CreatedAt).Take(250);
        }

        var rows = await owned.Select(r => new
        {
            r.Id, r.CourseName, r.Topic, r.LessonDateFrom, r.LessonDateTo, r.LifecycleStatus, r.ExpiredAt,
            UploadedAt = r.Submissions.Where(n =>
                n.Seller.Role == UserRole.Student &&
                n.Seller.IsTestAccount != null &&
                db.Users.Any(u =>
                    u.Id == r.BuyerId &&
                    u.Role == UserRole.Student &&
                    u.IsTestAccount == n.Seller.IsTestAccount)).Min(n => (DateTimeOffset?)n.CreatedAt),
            ReadyAt = ready.Where(n => n.RequestId == r.Id).Max(n => n.PdfGeneratedAt),
            Reviewing = r.Submissions.Where(n =>
                n.Seller.Role == UserRole.Student &&
                n.Seller.IsTestAccount != null &&
                db.Users.Any(u =>
                    u.Id == r.BuyerId &&
                    u.Role == UserRole.Student &&
                    u.IsTestAccount == n.Seller.IsTestAccount)).Any(n => InReview.Contains(n.Status)),
        }).ToListAsync(ct);

        if (requestId.HasValue && rows.Count == 0) return NotFound();

        return Ok(rows.Select(r => new
        {
            r.Id, r.CourseName, Topic = NoteRequest.DescribeScope(r.Topic, r.LessonDateFrom, r.LessonDateTo),
            r.LifecycleStatus, r.ExpiredAt, r.UploadedAt, r.ReadyAt,
            Stage = r.ReadyAt.HasValue ? "Ready" : r.Reviewing ? "Reviewing"
                : r.UploadedAt.HasValue ? "WaitingForReplacement" : "Waiting",
        }));
    }

    [HttpGet("progress/updates")]
    public async Task<IActionResult> Updates(CancellationToken ct)
    {
        if (BuyerId is not { } buyer) return Unauthorized();
        var cutoff = DateTimeOffset.UtcNow.AddDays(-60);
        await NoteRequestExpiry.CloseDueAsync(db, DateTimeOffset.UtcNow, ct, buyer);
        var owned = OwnedRequests(buyer);
        var submitted = await accountPartitions.SubmissionsForStudent(BuyerId).AsNoTracking()
            .Where(n => owned.Any(r => r.Id == n.RequestId) && n.CreatedAt >= cutoff)
            .OrderByDescending(n => n.CreatedAt).ThenBy(n => n.Id).Take(40)
            .Select(n => new { n.Id, n.RequestId, n.Request.CourseName, n.Request.Topic,
                n.Request.LessonDateFrom, n.Request.LessonDateTo, n.CreatedAt })
            .ToListAsync(ct);
        var available = await ReadyNotes
            .Where(n => owned.Any(r => r.Id == n.RequestId) && n.PdfGeneratedAt >= cutoff)
            .OrderByDescending(n => n.PdfGeneratedAt).ThenBy(n => n.Id).Take(40)
            .Select(n => new { n.Id, n.RequestId, n.Request.CourseName, n.Request.Topic,
                n.Request.LessonDateFrom, n.Request.LessonDateTo, CreatedAt = n.PdfGeneratedAt!.Value })
            .ToListAsync(ct);

        var expired = await owned.Where(r => r.ExpiredAt >= cutoff)
            .OrderByDescending(r => r.ExpiredAt).ThenBy(r => r.Id).Take(40)
            .Select(r => new { r.Id, r.CourseName, r.Topic, r.LessonDateFrom, r.LessonDateTo, When = r.ExpiredAt!.Value })
            .ToListAsync(ct);

        return Ok(submitted.Select(x => new RequestUpdate(x.Id, x.RequestId, x.CourseName,
                NoteRequest.DescribeScope(x.Topic, x.LessonDateFrom, x.LessonDateTo), "Uploaded", x.CreatedAt))
            .Concat(available.Select(x => new RequestUpdate(x.Id, x.RequestId, x.CourseName,
                NoteRequest.DescribeScope(x.Topic, x.LessonDateFrom, x.LessonDateTo), "Ready", x.CreatedAt)))
            .Concat(expired.Select(x => new RequestUpdate(x.Id, x.Id, x.CourseName,
                NoteRequest.DescribeScope(x.Topic, x.LessonDateFrom, x.LessonDateTo), "Expired", x.When)))
            .OrderByDescending(x => x.CreatedAt).ThenBy(x => x.Id).ThenBy(x => x.Kind).Take(40));
    }

    public sealed record RequestUpdate(
        Guid Id, Guid RequestId, string CourseName, string Topic, string Kind, DateTimeOffset CreatedAt);

    [HttpGet("{requestId:guid}/ready-notes")]
    public async Task<IActionResult> GetReadyNotes(Guid requestId, CancellationToken ct)
    {
        if (BuyerId is not { } buyer) return Unauthorized();
        if (!await OwnedRequests(buyer).AnyAsync(r => r.Id == requestId, ct)) return NotFound();

        var notes = await ReadyNotes.Where(n => n.RequestId == requestId)
            .OrderByDescending(n => n.PdfGeneratedAt).ThenBy(n => n.Id).Take(100)
            .Select(n => new
            {
                n.Id, n.Title, n.CreatedAt, n.PdfGeneratedAt, n.SalePrice,
                n.Request.CourseName, n.Request.Topic, n.Request.LessonDateFrom, n.Request.LessonDateTo,
                ContentType = n.Request.ContentType.HasValue ? n.Request.ContentType.Value.ToString() : "Legacy"
            })
            .ToListAsync(ct);
        return Ok(notes.Select(n => new
        {
            n.Id, n.Title, n.CreatedAt, n.PdfGeneratedAt, n.SalePrice, n.CourseName, n.ContentType,
            Topic = NoteRequest.DescribeScope(n.Topic, n.LessonDateFrom, n.LessonDateTo)
        }));
    }

    [HttpGet("{requestId:guid}/ready-notes/{noteId:guid}/preview")]
    public async Task<IActionResult> Preview(Guid requestId, Guid noteId, CancellationToken ct)
    {
        if (BuyerId is not { } buyer) return Unauthorized();
        var now = eligibility.UtcNow;
        var activeVerifications =
            eligibility.ActiveCanonicalFor(buyer, now);

        var path = await ReadyNotes
            .Where(n => n.Id == noteId && n.RequestId == requestId &&
                OwnedRequests(buyer).Any(r => r.Id == n.RequestId) &&
                n.Request.UniversityId != null &&
                n.Request.AcademicUnitId != null &&
                n.Request.AcademicProgramId != null &&
                activeVerifications.Any(v =>
                    v.UniversityId == n.Request.UniversityId &&
                    v.AcademicUnitId == n.Request.AcademicUnitId &&
                    v.AcademicProgramId == n.Request.AcademicProgramId))
            .Select(n => n.GeneratedPdfBlobPath).SingleOrDefaultAsync(ct);
        if (path is null) return NotFound();
        if (!await PreviewSlots.WaitAsync(0, ct))
            return StatusCode(429, new { message = "Önizleme şu anda yoğun. Biraz sonra tekrar deneyin." });
        try
        {
            await using var source = await storage.OpenReadAsync(path, ct);
            if (source is null) return NotFound();

            // Storage may return a non-seekable stream. Limit before parsing.
            using var buffer = new MemoryStream();
            var chunk = new byte[64 * 1024];
            while (true)
            {
                var read = await source.ReadAsync(chunk.AsMemory(), ct);
                if (read == 0) break;
                if (buffer.Length + read > MaxPdfBytes)
                    return UnprocessableEntity(new { message = "Bu not için önizleme oluşturulamıyor." });
                buffer.Write(chunk, 0, read);
            }
            buffer.Position = 0;
            using var document = PdfDocument.Open(buffer, ParsingOptions.LenientParsingOff);
            if (document.IsEncrypted || document.NumberOfPages < 2)
                return UnprocessableEntity(new { message = "Tek sayfalık veya korumalı notlarda tam içeriği paylaşmamak için önizleme gösterilmez.", pageCount = document.NumberOfPages });

            ct.ThrowIfCancellationRequested();
            var preview = new PdfDocumentBuilder();
            // NotMark's generated PDFs start with a cover and a contents page.
            // Copy one content page, without annotations or the source catalog.
            preview.AddPage(document, Math.Min(3, document.NumberOfPages),
                new PdfDocumentBuilder.AddPageOptions { KeepAnnotations = false });
            var bytes = preview.Build();
            Response.Headers["X-Note-Page-Count"] = document.NumberOfPages.ToString(System.Globalization.CultureInfo.InvariantCulture);
            Response.Headers["X-Content-Type-Options"] = "nosniff";
            return File(bytes, "application/pdf");
        }
        catch (Exception ex) when (ex is not OperationCanceledException and not OutOfMemoryException)
        {
            logger.LogWarning("Note preview unavailable for {NoteId} ({ExceptionType})", noteId, ex.GetType().Name);
            return StatusCode(503, new { message = "Önizleme şu anda açılamıyor." });
        }
        finally
        {
            PreviewSlots.Release();
        }
    }

    [HttpGet("{requestId:guid}/ready-notes/{noteId:guid}/preview-metadata")]
    public async Task<IActionResult> PreviewMetadata(Guid requestId, Guid noteId, CancellationToken ct)
    {
        if (BuyerId is not { } buyer) return Unauthorized();
        var now = eligibility.UtcNow;
        var activeVerifications =
            eligibility.ActiveCanonicalFor(buyer, now);

        var note = await ReadyNotes
            .Where(n => n.Id == noteId && n.RequestId == requestId &&
                OwnedRequests(buyer).Any(r => r.Id == n.RequestId) &&
                n.Request.UniversityId != null &&
                n.Request.AcademicUnitId != null &&
                n.Request.AcademicProgramId != null &&
                activeVerifications.Any(v =>
                    v.UniversityId == n.Request.UniversityId &&
                    v.AcademicUnitId == n.Request.AcademicUnitId &&
                    v.AcademicProgramId == n.Request.AcademicProgramId))
            .Select(n => new
            {
                n.GeneratedPdfBlobPath,
                n.PdfGeneratedAt,
                n.PdfGenerationModelName,
                n.PdfConversionPromptVersion,
                n.PdfTemplateVersion,
                n.Request.CourseName,
                n.Request.Topic,
                n.Request.LessonDateFrom,
                n.Request.LessonDateTo,
                ContentType = n.Request.ContentType.HasValue
                    ? n.Request.ContentType.Value.ToString() : "Legacy"
            }).SingleOrDefaultAsync(ct);
        if (note?.GeneratedPdfBlobPath is not { } path) return NotFound();
        if (!await PreviewSlots.WaitAsync(0, ct))
            return StatusCode(429, new { message = "Önizleme şu anda yoğun. Biraz sonra tekrar deneyin." });
        try
        {
            await using var source = await storage.OpenReadAsync(path, ct);
            if (source is null) return NotFound();

            // Storage may return a non-seekable stream. Limit before parsing.
            using var buffer = new MemoryStream();
            var chunk = new byte[64 * 1024];
            while (true)
            {
                var read = await source.ReadAsync(chunk.AsMemory(), ct);
                if (read == 0) break;
                if (buffer.Length + read > MaxPdfBytes)
                    return UnprocessableEntity(new { message = "Bu not için önizleme oluşturulamıyor." });
                buffer.Write(chunk, 0, read);
            }
            buffer.Position = 0;
            using var document = PdfDocument.Open(buffer, ParsingOptions.LenientParsingOff);
            if (document.IsEncrypted || document.NumberOfPages < 2)
                return UnprocessableEntity(new { message = "Tek sayfalık veya korumalı notlarda tam içeriği paylaşmamak için önizleme gösterilmez.", pageCount = document.NumberOfPages });

            ct.ThrowIfCancellationRequested();
            var modelJson = await db.NotePdfGenerationArtifacts
                .AsNoTracking()
                .Where(a => a.NoteSubmissionId == noteId &&
                    a.RenderedAt <= note.PdfGeneratedAt &&
                    a.UpdatedAt <= note.PdfGeneratedAt &&
                    a.ModelName == note.PdfGenerationModelName &&
                    a.PromptVersion == note.PdfConversionPromptVersion &&
                    a.TemplateVersion == note.PdfTemplateVersion)
                .Select(a => a.DocumentModelJson)
                .SingleOrDefaultAsync(ct);

            var topics = new List<string>();

            if (!string.IsNullOrWhiteSpace(modelJson))
            {
                try
                {
                    var model = JsonSerializer.Deserialize<NoteDocumentModel>(
                        modelJson, new JsonSerializerOptions(JsonSerializerDefaults.Web));

                    if (model?.Sections is not null)
                    {
                        topics = model.Sections
                            .Select(section => section?.Heading?.Trim())
                            .Where(heading => !string.IsNullOrWhiteSpace(heading) &&
                                heading.Length <= 180 &&
                                !heading.Any(char.IsControl))
                            .Select(heading => heading!)
                            .Distinct(StringComparer.Ordinal)
                            .Take(100)
                            .ToList();
                    }
                }
                catch (JsonException)
                {
                    logger.LogWarning(
                        "Preview metadata unavailable for {NoteId}", noteId);
                }
            }

            Response.Headers["X-Content-Type-Options"] = "nosniff";

            return Ok(new
            {
                Heading = NoteRequest.DescribeScope(
                    note.Topic, note.LessonDateFrom, note.LessonDateTo),
                note.CourseName,
                note.ContentType,
                PageCount = document.NumberOfPages,
                Topics = topics
            });
        }
        catch (Exception ex) when (ex is not OperationCanceledException and not OutOfMemoryException)
        {
            logger.LogWarning("Note preview unavailable for {NoteId} ({ExceptionType})", noteId, ex.GetType().Name);
            return StatusCode(503, new { message = "Önizleme şu anda açılamıyor." });
        }
        finally
        {
            PreviewSlots.Release();
        }
    }
}
