using Microsoft.EntityFrameworkCore;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;

namespace NotMarket.Api.Services;

public sealed class NotePdfGenerationBackgroundService(
    INotePdfGenerationQueue queue,
    IServiceScopeFactory scopeFactory,
    ILogger<NotePdfGenerationBackgroundService> logger)
    : BackgroundService
{
    private const int BatchSize = 100;

    protected override async Task ExecuteAsync(
        CancellationToken stoppingToken)
    {
        logger.LogInformation(
            "Durable PDF generation worker started.");

        using var linked =
            CancellationTokenSource.CreateLinkedTokenSource(
                stoppingToken);

        var drainTask = DrainLegacyQueueAsync(linked.Token);

        try
        {
            while (!linked.IsCancellationRequested)
            {
                try
                {
                    var pendingIds =
                        await FindPendingAsync(linked.Token);

                    foreach (var submissionId in pendingIds)
                    {
                        linked.Token.ThrowIfCancellationRequested();

                        await ProcessAsync(
                            submissionId,
                            linked.Token);
                    }
                }
                catch (OperationCanceledException)
                    when (linked.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception exception)
                {
                    logger.LogError(
                        exception,
                        "Durable PDF recovery scan failed.");
                }

                await Task.Delay(
                    TimeSpan.FromSeconds(2),
                    linked.Token);
            }
        }
        catch (OperationCanceledException)
            when (linked.IsCancellationRequested)
        {
        }
        finally
        {
            linked.Cancel();
            await drainTask;

            logger.LogInformation(
                "Durable PDF generation worker stopped.");
        }
    }

    private async Task<List<Guid>> FindPendingAsync(
        CancellationToken ct)
    {
        await using var scope =
            scopeFactory.CreateAsyncScope();

        var db = scope.ServiceProvider
            .GetRequiredService<AppDbContext>();

        return await db.Database.SqlQueryRaw<Guid>(
            """
            SELECT n."Id" AS "Value"
            FROM "NoteSubmissions" n
            WHERE n."Status" IN (
                'PdfGeneration', 'PdfGenerating'
            )
            AND NOT EXISTS (
                SELECT 1
                FROM "NotePdfGenerationAttempts" a
                WHERE a."SubmissionId" = n."Id"
                  AND a."Status" = 'Running'
                  AND a."LeaseExpiresAt" > clock_timestamp()
            )
            ORDER BY n."CreatedAt", n."Id"
            LIMIT 100
            """)
            .ToListAsync(ct);
    }

    private async Task ProcessAsync(
        Guid submissionId,
        CancellationToken ct)
    {
        try
        {
            await using var scope =
                scopeFactory.CreateAsyncScope();

            var orchestrator = scope.ServiceProvider
                .GetRequiredService<
                    INotePdfGenerationOrchestrator>();

            var result = await orchestrator.GenerateAsync(
                submissionId,
                ct);

            logger.LogInformation(
                "PDF generation completed. " +
                "SubmissionId: {SubmissionId}, Bytes: {Bytes}",
                result.NoteSubmissionId,
                result.GeneratedPdfBytes);
        }
        catch (OperationCanceledException)
            when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception exception)
        {
            logger.LogWarning(
                exception,
                "PDF execution ended. SubmissionId: {SubmissionId}",
                submissionId);
        }
    }

    private async Task DrainLegacyQueueAsync(
        CancellationToken ct)
    {
        try
        {
            // Existing callers remain compatible.
            // PostgreSQL is the authoritative work queue.
            await foreach (var item in queue.ReadAllAsync(ct))
            {
                logger.LogDebug(
                    "Legacy PDF notification received: {SubmissionId}",
                    item.NoteSubmissionId);
            }
        }
        catch (OperationCanceledException)
            when (ct.IsCancellationRequested)
        {
        }
    }
}
