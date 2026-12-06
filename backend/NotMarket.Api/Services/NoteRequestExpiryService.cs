using Microsoft.EntityFrameworkCore;
using NotMarket.Api.Data;
using NotMarket.Api.Domain;

namespace NotMarket.Api.Services;

internal static class NoteRequestExpiry
{
    public static Task<int> CloseDueAsync(AppDbContext db, DateTimeOffset now,
        CancellationToken ct, Guid? buyerId = null)
    {
        var query = db.NoteRequests.Where(r => r.ExpiresAt <= now && r.ExpiredAt == null &&
            (r.LifecycleStatus == NoteRequestLifecycle.Active || r.LifecycleStatus == NoteRequestLifecycle.Paused));
        if (buyerId.HasValue)
            query = query.Where(r => r.BuyerId == buyerId.Value);

        // Single atomic update: competing workers cannot produce duplicate expiry events.
        return query.ExecuteUpdateAsync(set => set
            .SetProperty(r => r.LifecycleStatus, NoteRequestLifecycle.Closed)
            .SetProperty(r => r.ExpiredAt, r => r.ExpiresAt), ct);
    }
}

internal sealed class NoteRequestExpiryService(
    IServiceScopeFactory scopes, ILogger<NoteRequestExpiryService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        do
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                await NoteRequestExpiry.CloseDueAsync(db, DateTimeOffset.UtcNow, stoppingToken);
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogError(ex, "Could not close expired note requests; retry on next tick.");
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
