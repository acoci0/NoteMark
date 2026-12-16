using Microsoft.EntityFrameworkCore;
using NotMarket.Api.Data;

namespace NotMarket.Api.Services;

// Every update is fenced by the attempt UUID and PostgreSQL's own clock.
// No physical PostgreSQL session is held while the AI/provider is running.
public sealed class NoteReviewLease(IServiceScopeFactory scopes, IConfiguration config,
    ILogger<NoteReviewLease> logger)
{
    private int Seconds => Math.Clamp(config.GetValue("NoteReviewLease:Seconds", 120), 6, 900);
    public TimeSpan PollInterval => TimeSpan.FromSeconds(
        Math.Clamp(config.GetValue("NoteReviewLease:PollSeconds", 15), 1, 120));

    public async Task<bool> AcquireAsync(AppDbContext db, Guid id, Guid owner, CancellationToken ct) =>
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE "NoteSubmissions"
            SET "Status" = 'AiReview', "ReviewLeaseId" = {owner},
                "ReviewLeaseExpiresAt" = clock_timestamp() + make_interval(secs => {Seconds})
            WHERE "Id" = {id} AND ("Status" = 'Uploaded' OR
                ("Status" = 'AiReview' AND
                 ("ReviewLeaseExpiresAt" IS NULL OR "ReviewLeaseExpiresAt" <= clock_timestamp())))
            """, ct) == 1;

    public async Task RenewUntilStoppedAsync(Guid id, Guid owner, CancellationTokenSource work,
        CancellationToken stop)
    {
        try
        {
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(Seconds / 3.0));
            while (await timer.WaitForNextTickAsync(stop))
            {
                await using var scope = scopes.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                using var deadline = CancellationTokenSource.CreateLinkedTokenSource(stop);
                deadline.CancelAfter(TimeSpan.FromSeconds(Seconds / 3.0));
                var changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
                    UPDATE "NoteSubmissions"
                    SET "ReviewLeaseExpiresAt" = clock_timestamp() + make_interval(secs => {Seconds})
                    WHERE "Id" = {id} AND "Status" = 'AiReview' AND "ReviewLeaseId" = {owner}
                      AND "ReviewLeaseExpiresAt" > clock_timestamp()
                    """, deadline.Token);
                if (changed == 1) continue;
                await work.CancelAsync();
                return;
            }
        }
        catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
        catch (Exception error)
        {
            logger.LogWarning(error, "AI inceleme sahipliği yenilenemedi: {NoteSubmissionId}", id);
            await work.CancelAsync();
        }
    }

    // Call inside the transaction that saves the review. A row lock acquired
    // here prevents a successor from racing the status/result commit.
    public async Task<bool> FenceResultAsync(AppDbContext db, Guid id, Guid owner, CancellationToken ct) =>
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE "NoteSubmissions" SET "ReviewLeaseId" = NULL, "ReviewLeaseExpiresAt" = NULL
            WHERE "Id" = {id} AND "Status" = 'AiReview' AND "ReviewLeaseId" = {owner}
              AND "ReviewLeaseExpiresAt" > clock_timestamp()
            """, ct) == 1;

    public async Task ReleaseAsync(AppDbContext db, Guid id, Guid owner, CancellationToken ct) =>
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE "NoteSubmissions"
            SET "Status" = 'Uploaded', "ReviewLeaseId" = NULL, "ReviewLeaseExpiresAt" = NULL
            WHERE "Id" = {id} AND "Status" = 'AiReview' AND "ReviewLeaseId" = {owner}
            """, ct);
}
