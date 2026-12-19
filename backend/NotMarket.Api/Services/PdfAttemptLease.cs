using Microsoft.EntityFrameworkCore;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;

namespace NotMarket.Api.Services;

public sealed class PdfAttemptLease(AppDbContext db)
{
    public async Task LockSubmissionAsync(
        Guid submissionId,
        CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException(
                "An active transaction is required.");

        var lockKey = submissionId.ToString("D");

        await db.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_advisory_xact_lock(730401, hashtext({lockKey}))",
            ct);
    }


    public async Task<NotePdfGenerationAttempt?> ClaimAsync(
        Guid submissionId,
        int seconds,
        CancellationToken ct)
    {
        seconds = Math.Clamp(seconds, 6, 900);

        await using var tx =
            await db.Database.BeginTransactionAsync(ct);

        await LockSubmissionAsync(submissionId, ct);

        var submission = await db.NoteSubmissions
            .SingleOrDefaultAsync(x => x.Id == submissionId, ct);

        if (submission is null)
            return null;

        if (submission.Status != NoteSubmissionStatus.PdfGeneration &&
            submission.Status != NoteSubmissionStatus.PdfGenerating)
            return null;

        var attempt = await db.NotePdfGenerationAttempts
            .AsNoTracking()
            .SingleOrDefaultAsync(
                x => x.SubmissionId == submissionId &&
                    (x.Status == PdfGenerationAttemptStatus.Queued ||
                     x.Status == PdfGenerationAttemptStatus.Running),
                ct);

        if (attempt is null)
        {
            attempt = new NotePdfGenerationAttempt
            {
                SubmissionId = submissionId,
                IdempotencyKey = Guid.NewGuid(),
                Status = PdfGenerationAttemptStatus.Queued,
                CreatedAt = DateTimeOffset.UtcNow
            };

            db.NotePdfGenerationAttempts.Add(attempt);
            await db.SaveChangesAsync(ct);
            db.Entry(attempt).State = EntityState.Detached;
        }

        var token = Guid.NewGuid();

        var affected =
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"""
                UPDATE "NotePdfGenerationAttempts"
                SET "Status" = 'Running',
                    "LeaseToken" = {token},
                    "LeaseExpiresAt" = clock_timestamp()
                        + make_interval(secs => {seconds}),
                    "StartedAt" = COALESCE(
                        "StartedAt", clock_timestamp())
                WHERE "Id" = {attempt.Id}
                  AND (
                      "Status" = 'Queued'
                      OR (
                          "Status" = 'Running'
                          AND "LeaseExpiresAt" <= clock_timestamp()
                      )
                  )
                """,
                ct);

        if (affected != 1)
            return null;

        submission.Status =
            NoteSubmissionStatus.PdfGenerating;

        submission.PdfGenerationAttemptCount++;
        submission.PdfGenerationError = null;

        await db.SaveChangesAsync(ct);

        var claimed = await db.NotePdfGenerationAttempts
            .AsNoTracking()
            .SingleAsync(x => x.Id == attempt.Id, ct);

        await tx.CommitAsync(ct);

        db.ChangeTracker.Clear();

        return claimed;
    }

    public async Task<bool> RenewAsync(
        Guid attemptId,
        Guid leaseToken,
        int seconds,
        CancellationToken ct)
    {
        seconds = Math.Clamp(seconds, 6, 900);

        var affected =
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"""
                UPDATE "NotePdfGenerationAttempts"
                SET "LeaseExpiresAt" =
                    clock_timestamp() +
                    make_interval(secs => {seconds})
                WHERE "Id" = {attemptId}
                  AND "LeaseToken" = {leaseToken}
                  AND "Status" = 'Running'
                  AND "LeaseExpiresAt" > clock_timestamp()
                """,
                ct);

        return affected == 1;
    }

    public async Task<bool> FenceAsync(
        Guid attemptId,
        Guid leaseToken,
        CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException(
                "An active transaction is required.");

        var affected =
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"""
                UPDATE "NotePdfGenerationAttempts"
                SET "LeaseExpiresAt" = "LeaseExpiresAt"
                WHERE "Id" = {attemptId}
                  AND "LeaseToken" = {leaseToken}
                  AND "Status" = 'Running'
                  AND "LeaseExpiresAt" > clock_timestamp()
                """,
                ct);

        return affected == 1;
    }
}
