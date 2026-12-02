using Acoustics.Domain;
using Acoustics.Infrastructure.Persistence;
using Acoustics.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;

namespace Acoustics.Infrastructure.Jobs;

/// <summary>The job queue is just the <c>simulation_jobs</c> table (spec §6.3). No message broker needed.</summary>
public interface IJobQueue
{
    /// <summary>Atomically takes the oldest queued job and marks it Running. Null when the queue is empty.</summary>
    Task<SimulationJob?> TryClaimAsync(string workerId, DateTimeOffset now, CancellationToken ct);

    /// <summary>Marks Running jobs whose heartbeat is older than <paramref name="staleBefore"/> as Failed (spec §6.5).</summary>
    Task<IReadOnlyList<StaleJob>> FailStaleAsync(DateTimeOffset staleBefore, DateTimeOffset now, CancellationToken ct);
}

public sealed record StaleJob(Guid JobId, Guid RunId, Guid OwnerId);

public sealed class JobQueue(AcousticsDbContext db) : IJobQueue
{
    public const string StaleError = "Worker stopped unexpectedly";

    public async Task<SimulationJob?> TryClaimAsync(string workerId, DateTimeOffset now, CancellationToken ct)
    {
        // FOR UPDATE SKIP LOCKED: concurrent workers skip rows another transaction has locked, so no job is
        // claimed twice and nobody waits. The interpolated values become SQL parameters (no injection risk).
        var claimed = await db.SimulationJobs
            .FromSql($"""
                UPDATE simulation_jobs
                SET status = 'Running', worker_id = {workerId}, started_at = {now}, heartbeat_at = {now}, stage = 'starting'
                WHERE id = (
                    SELECT id FROM simulation_jobs
                    WHERE status = 'Queued'
                    ORDER BY created_at
                    FOR UPDATE SKIP LOCKED
                    LIMIT 1
                )
                RETURNING *
                """)
            .AsNoTracking()
            .ToListAsync(ct);
        return claimed.SingleOrDefault();
    }

    public async Task<IReadOnlyList<StaleJob>> FailStaleAsync(DateTimeOffset staleBefore, DateTimeOffset now, CancellationToken ct)
    {
        var stale = db.SimulationJobs.Where(j => j.Status == JobStatus.Running && j.HeartbeatAt < staleBefore);
        var found = await stale.Select(j => new StaleJob(j.Id, j.RunId, j.Run!.OwnerId)).ToListAsync(ct);
        if (found.Count == 0) return found;

        var ids = found.Select(j => j.JobId).ToList();
        await db.SimulationJobs
            .Where(j => ids.Contains(j.Id) && j.Status == JobStatus.Running)
            .ExecuteUpdateAsync(s => s
                .SetProperty(j => j.Status, JobStatus.Failed)
                .SetProperty(j => j.Error, StaleError)
                .SetProperty(j => j.FinishedAt, now), ct);
        return found;
    }
}
