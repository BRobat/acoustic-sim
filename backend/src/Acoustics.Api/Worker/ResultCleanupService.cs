using Acoustics.Domain;
using Acoustics.Infrastructure.Blobs;
using Acoustics.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Acoustics.Api.Worker;

/// <summary>
/// Deletes blob folders that no longer belong to a result (spec §9): rooms deleted while the API was down,
/// a crash between writing blobs and saving the result, … Runs shortly after start-up and then every hour.
/// Deleting a room removes its blobs right away (RoomService); this is the safety net.
/// </summary>
public sealed class ResultCleanupService(IServiceScopeFactory scopes, IBlobStore blobs, TimeProvider clock, ILogger<ResultCleanupService> log)
    : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromHours(1);
    private static readonly TimeSpan MinAge = TimeSpan.FromMinutes(10); // never touch a folder a job may still be writing

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Interval, clock);
        do
        {
            try
            {
                int deleted = await CleanOnceAsync(stoppingToken);
                if (deleted > 0) log.LogInformation("Deleted {Count} orphaned result folder(s)", deleted);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogError(e, "Result cleanup failed");
            }
        }
        while (await NextTickAsync(timer, stoppingToken));
    }

    public async Task<int> CleanOnceAsync(CancellationToken ct)
    {
        var cutoff = clock.GetUtcNow() - MinAge;
        var candidates = (await blobs.ListPrefixesAsync("results/", ct))
            .Where(p => p.LastWrite < cutoff)
            .Select(p => (p.Prefix, JobId: Guid.TryParse(p.Prefix.Split('/')[1], out var id) ? id : (Guid?)null))
            .ToList();
        if (candidates.Count == 0) return 0;

        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AcousticsDbContext>();
        var ids = candidates.Where(c => c.JobId is not null).Select(c => c.JobId!.Value).ToList();
        var keep = await db.SimulationJobs
            .Where(j => ids.Contains(j.Id) && (j.Result != null || j.Status == JobStatus.Queued || j.Status == JobStatus.Running))
            .Select(j => j.Id)
            .ToListAsync(ct);

        int deleted = 0;
        foreach (var (prefix, jobId) in candidates)
        {
            if (jobId is { } id && keep.Contains(id)) continue;
            await blobs.DeletePrefixAsync(prefix, ct);
            deleted++;
        }
        return deleted;
    }

    /// <summary>Waits for the next timer tick; false when the app is shutting down.</summary>
    private static async Task<bool> NextTickAsync(PeriodicTimer timer, CancellationToken ct)
    {
        try { return await timer.WaitForNextTickAsync(ct); }
        catch (OperationCanceledException) { return false; }
    }
}
