using Microsoft.EntityFrameworkCore;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;

namespace NotMarket.Api.Services;

public sealed record AdminPdfAttemptDecision(
    string Outcome,
    NotePdfGenerationAttempt? Attempt);

public sealed class AdminPdfAttemptService(AppDbContext db)
{
    public async Task<AdminPdfAttemptDecision> StartAsync(
        Guid submissionId,
        Guid key,
        CancellationToken ct)
    {
        if (key == Guid.Empty)
            throw new ArgumentException(
                "Invalid idempotency key.", nameof(key));

        if (!db.Database.IsNpgsql())
            throw new InvalidOperationException(
                "Admin PDF attempts require PostgreSQL.");

        await using var tx =
            await db.Database.BeginTransactionAsync(ct);

        var lockKey = submissionId.ToString("D");

        await db.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_advisory_xact_lock(730401, hashtext({lockKey}))",
            ct);

        var submission = await db.NoteSubmissions
            .SingleOrDefaultAsync(x => x.Id == submissionId, ct);

        if (submission is null)
            return new("not_found", null);

        var existing = await db.NotePdfGenerationAttempts
            .AsNoTracking()
            .SingleOrDefaultAsync(
                x => x.SubmissionId == submissionId
                  && x.IdempotencyKey == key,
                ct);

        if (existing?.ApprovalPayloadHash is not null)
            return new("idempotency_mismatch", null);

        if (existing is not null)
            return new(
                existing.ErrorCode switch
                {
                    "active_attempt_exists" => "active_conflict",
                    "invalid_status" => "invalid_status",
                    _ => "existing"
                },
                existing);

        var active = await db.NotePdfGenerationAttempts
            .AsNoTracking()
            .SingleOrDefaultAsync(
                x => x.SubmissionId == submissionId
                  && (x.Status == PdfGenerationAttemptStatus.Queued
                   || x.Status == PdfGenerationAttemptStatus.Running),
                ct);

        if (active is not null)
        {
            var rejected = new NotePdfGenerationAttempt
            {
                SubmissionId = submissionId,
                IdempotencyKey = key,
                Status = PdfGenerationAttemptStatus.Failed,
                CreatedAt = DateTimeOffset.UtcNow,
                CompletedAt = DateTimeOffset.UtcNow,
                ErrorCode = "active_attempt_exists",
                ConflictingAttemptId = active.Id
            };

            db.NotePdfGenerationAttempts.Add(rejected);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return new("active_conflict", rejected);
        }

        if (submission.Status != NoteSubmissionStatus.Approved
            && submission.Status != NoteSubmissionStatus.PdfGenerationFailed)
        {
            var rejected = new NotePdfGenerationAttempt
            {
                SubmissionId = submissionId,
                IdempotencyKey = key,
                Status = PdfGenerationAttemptStatus.Failed,
                CreatedAt = DateTimeOffset.UtcNow,
                CompletedAt = DateTimeOffset.UtcNow,
                ErrorCode = "invalid_status"
            };

            db.NotePdfGenerationAttempts.Add(rejected);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return new("invalid_status", rejected);
        }

        var attempt = new NotePdfGenerationAttempt
        {
            SubmissionId = submissionId,
            IdempotencyKey = key,
            Status = PdfGenerationAttemptStatus.Queued,
            CreatedAt = DateTimeOffset.UtcNow
        };

        db.NotePdfGenerationAttempts.Add(attempt);

        submission.Status = NoteSubmissionStatus.PdfGeneration;
        submission.PdfGenerationError = null;

        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        return new("created", attempt);
    }

    public Task<NotePdfGenerationAttempt?> FindAsync(
        Guid submissionId,
        Guid key,
        CancellationToken ct)
    {
        return db.NotePdfGenerationAttempts
            .AsNoTracking()
            .SingleOrDefaultAsync(
                x => x.SubmissionId == submissionId
                  && x.IdempotencyKey == key,
                ct);
    }
}
