using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;

namespace NotMarket.Api.Services;

public sealed class NoteReviewBackgroundService(
    INoteReviewQueue queue,
    IServiceScopeFactory scopeFactory,
    ILogger<NoteReviewBackgroundService> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            try
            {
                await RecoverAsync(stoppingToken);
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                // A temporary DB failure must not kill the queue worker.
                logger.LogError(ex, "Bekleyen not incelemeleri geri alınamadı.");
            }

            var nextSweep = DateTimeOffset.UtcNow.AddSeconds(30);
            while (!stoppingToken.IsCancellationRequested)
            {
                var now = DateTimeOffset.UtcNow;
                if (now >= nextSweep)
                {
                    nextSweep = now.AddSeconds(30);
                    try
                    {
                        await RecoverAsync(stoppingToken, startup: false);
                    }
                    catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
                    {
                        logger.LogWarning(ex, "Sıraya ulaşmayan notlar tekrar kontrol edilemedi.");
                    }
                    continue;
                }

                using var wait = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                wait.CancelAfter(nextSweep - now);
                Guid id;
                try
                {
                    id = await queue.DequeueAsync(wait.Token);
                }
                catch (OperationCanceledException) when (!stoppingToken.IsCancellationRequested)
                {
                    continue;
                }
                await ProcessAsync(id, recoverInterrupted: false, stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
    }

    private async Task RecoverAsync(CancellationToken ct, bool startup = true)
    {
        List<Guid> ids;
        await using (var scope = scopeFactory.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var cutoff = DateTimeOffset.UtcNow.AddSeconds(-30);
            var candidates = db.NoteSubmissions.AsNoTracking().Where(x =>
                startup
                    ? x.Status == NoteSubmissionStatus.Uploaded || x.Status == NoteSubmissionStatus.AiReview
                    : x.Status == NoteSubmissionStatus.Uploaded && x.CreatedAt <= cutoff);
            ids = await candidates.OrderBy(x => x.CreatedAt)
                .Select(x => x.Id)
                .ToListAsync(ct);
        }

        // Process the snapshot directly: filling our own bounded channel before
        // its consumer starts can deadlock when there are more than 100 records.
        foreach (var id in ids)
        {
            ct.ThrowIfCancellationRequested();
            await ProcessAsync(id, recoverInterrupted: startup, ct);
        }
    }

    private async Task ProcessAsync(Guid id, bool recoverInterrupted, CancellationToken ct)
    {
        try
        {
            await using var scope = scopeFactory.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

            // Hold a database-session lock while working. A replacement instance
            // must not reset a note still being reviewed by the old instance.
            await db.Database.OpenConnectionAsync(ct);
            var connection = db.Database.GetDbConnection();
            var locked = false;
            try
            {
                locked = await ExecuteLockAsync(connection, id, acquire: true, ct);
                if (!locked)
                    return;

                if (recoverInterrupted)
                {
                    await db.NoteSubmissions
                        .Where(x => x.Id == id && x.Status == NoteSubmissionStatus.AiReview)
                        .ExecuteUpdateAsync(s => s.SetProperty(
                            x => x.Status, NoteSubmissionStatus.Uploaded), ct);
                }

                // The startup scan and the in-memory queue can contain the same item.
                if (!await db.NoteSubmissions.AsNoTracking()
                    .AnyAsync(x => x.Id == id && x.Status == NoteSubmissionStatus.Uploaded, ct))
                    return;

                var orchestrator = scope.ServiceProvider.GetRequiredService<INoteReviewOrchestrator>();
                await orchestrator.ReviewAsync(id, ct);
            }
            finally
            {
                try
                {
                    if (locked)
                        await ExecuteLockAsync(connection, id, acquire: false, CancellationToken.None);
                }
                finally
                {
                    await db.Database.CloseConnectionAsync();
                }
            }
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogError(ex, "Not AI incelemesi başarısız oldu. NoteSubmissionId: {NoteSubmissionId}", id);
        }
    }

    private static async Task<bool> ExecuteLockAsync(
        DbConnection connection, Guid id, bool acquire, CancellationToken ct)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = acquire
            ? "SELECT pg_try_advisory_lock(hashtextextended(@id, 60517))"
            : "SELECT pg_advisory_unlock(hashtextextended(@id, 60517))";
        command.CommandTimeout = 5;
        var parameter = command.CreateParameter();
        parameter.ParameterName = "id";
        parameter.Value = id.ToString("D");
        command.Parameters.Add(parameter);
        return await command.ExecuteScalarAsync(ct) is true;
    }
}
