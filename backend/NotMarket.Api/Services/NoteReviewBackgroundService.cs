using Microsoft.EntityFrameworkCore;
using NotMarket.Api.Data;

namespace NotMarket.Api.Services;

public sealed class NoteReviewBackgroundService(
    INoteReviewQueue queue,
    NoteReviewLease lease,
    IServiceScopeFactory scopeFactory,
    ILogger<NoteReviewBackgroundService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            var nextSweep = DateTimeOffset.UtcNow;
            while (!stoppingToken.IsCancellationRequested)
            {
                var now = DateTimeOffset.UtcNow;
                if (now >= nextSweep)
                {
                    await RecoverAsync(stoppingToken);
                    nextSweep = DateTimeOffset.UtcNow + lease.PollInterval;
                    continue;
                }

                using var wait = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                wait.CancelAfter(nextSweep - now);
                Guid id;
                try { id = await queue.DequeueAsync(wait.Token); }
                catch (OperationCanceledException) when (!stoppingToken.IsCancellationRequested) { continue; }
                await ProcessAsync(id, stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }

    private async Task RecoverAsync(CancellationToken ct)
    {
        try
        {
            List<Guid> candidates;
            await using (var scope = scopeFactory.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                candidates = await db.Database.SqlQuery<Guid>($"""
                    SELECT "Id" AS "Value" FROM "NoteSubmissions"
                    WHERE ("Status" = 'Uploaded' AND "CreatedAt" <= clock_timestamp() - make_interval(secs => {lease.PollInterval.TotalSeconds}))
                       OR ("Status" = 'AiReview' AND
                           ("ReviewLeaseExpiresAt" IS NULL OR "ReviewLeaseExpiresAt" <= clock_timestamp()))
                    ORDER BY "CreatedAt" LIMIT 25
                    """).ToListAsync(ct);
            }
            foreach (var id in candidates)
                await ProcessAsync(id, ct);
        }
        catch (Exception error) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning(error, "Bekleyen not incelemeleri taranamadı.");
        }
    }

    private async Task ProcessAsync(Guid id, CancellationToken ct)
    {
        try
        {
            await using var scope = scopeFactory.CreateAsyncScope();
            var orchestrator = scope.ServiceProvider.GetRequiredService<INoteReviewOrchestrator>();
            await orchestrator.ReviewAsync(id, ct);
        }
        catch (Exception error) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning(error, "AI incelemesi tamamlanamadı: {NoteSubmissionId}", id);
        }
    }
}
