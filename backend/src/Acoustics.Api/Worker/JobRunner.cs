using System.Diagnostics;
using Acoustics.Api.Options;
using Acoustics.Api.Simulations;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Infrastructure.Blobs;
using Acoustics.Infrastructure.Persistence;
using Acoustics.Infrastructure.Persistence.Entities;
using Acoustics.Solvers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Acoustics.Api.Worker;

/// <summary>
/// Runs one claimed job from start to finish (spec §6.4). Scoped: the worker creates a new DI scope
/// (and so a fresh DbContext) for every job.
/// </summary>
public sealed class JobRunner(
    AcousticsDbContext db,
    IServiceProvider services,
    IBlobStore blobs,
    IJobNotifier notifier,
    IOptions<LimitsOptions> limits,
    TimeProvider clock,
    ILogger<JobRunner> log)
{
    private static readonly TimeSpan HeartbeatInterval = TimeSpan.FromMilliseconds(500);

    public async Task RunAsync(SimulationJob job, CancellationToken stopping)
    {
        using var scope = log.BeginScope(new Dictionary<string, object> { ["JobId"] = job.Id, ["RunId"] = job.RunId, ["Method"] = job.Method });

        var run = await db.SimulationRuns.AsNoTracking().Include(r => r.RoomVersion)
            .FirstOrDefaultAsync(r => r.Id == job.RunId, stopping);
        if (run?.RoomVersion is not { } version) return; // the room was deleted between claim and load

        var userId = run.OwnerId;
        var prefix = $"results/{job.Id}/";
        var state = new RunState();

        using var cts = CancellationTokenSource.CreateLinkedTokenSource(stopping);
        if (limits.Value.Enabled) cts.CancelAfter(TimeSpan.FromSeconds(limits.Value.MaxJobSeconds));

        log.LogInformation("Job started");
        await notifier.StatusAsync(userId, new JobStatusEvent(job.Id, job.RunId, JobStatus.Running, 0, "starting", null), stopping);

        try
        {
            var materials = version.MaterialsSnapshot.ToDictionary(m => m.Id);
            var input = new SimulationInput(version.Geometry, RoomModel.Build(version.Geometry, materials), run.Settings);
            var solver = services.GetRequiredKeyedService<ISolver>(job.Method);

            // CPU-heavy work goes on its own thread (LongRunning), so it doesn't starve the thread pool
            // that serves HTTP requests. The solver reports progress into `state`; this method reads it.
            var solverTask = Task.Factory.StartNew(
                () => solver.Run(input, state, cts.Token), cts.Token, TaskCreationOptions.LongRunning, TaskScheduler.Default);

            await HeartbeatUntilDoneAsync(job, userId, solverTask, state, cts, stopping);
            var output = await solverTask;

            await SaveResultAsync(job, userId, prefix, output, stopping);
            log.LogInformation("Job succeeded in {Seconds:0.0} s", state.Elapsed.TotalSeconds);
        }
        catch (OperationCanceledException) when (cts.IsCancellationRequested)
        {
            await blobs.DeletePrefixAsync(prefix, CancellationToken.None);
            if (state.Deleted) return; // nothing left to update

            if (state.UserCancelled)
                await FinishAsync(job, userId, JobStatus.Cancelled, null);
            else if (stopping.IsCancellationRequested)
                await FinishAsync(job, userId, JobStatus.Failed, "The server shut down while the job was running");
            else
                await FinishAsync(job, userId, JobStatus.Failed, $"The job exceeded the time limit of {limits.Value.MaxJobSeconds} s");
        }
        catch (Exception e)
        {
            log.LogError(e, "Job failed");
            await blobs.DeletePrefixAsync(prefix, CancellationToken.None);
            var message = e.Message.Length > 300 ? e.Message[..300] + "…" : e.Message;
            await FinishAsync(job, userId, JobStatus.Failed, $"Solver error: {message}");
        }
    }

    /// <summary>
    /// Every 0.5 s while the solver runs: store progress + heartbeat, check the cancel flag, push jobStatus.
    /// </summary>
    private async Task HeartbeatUntilDoneAsync(
        SimulationJob job, Guid userId, Task solverTask, RunState state, CancellationTokenSource cts, CancellationToken stopping)
    {
        while (!solverTask.IsCompleted)
        {
            await Task.WhenAny(solverTask, Task.Delay(HeartbeatInterval, clock, stopping)); // WhenAny never throws
            if (solverTask.IsCompleted || stopping.IsCancellationRequested) return;

            var (fraction, stage) = state.Latest;
            int updated = await db.SimulationJobs
                .Where(j => j.Id == job.Id && j.Status == JobStatus.Running)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(j => j.Progress, (float)fraction)
                    .SetProperty(j => j.Stage, stage)
                    .SetProperty(j => j.HeartbeatAt, clock.GetUtcNow()), CancellationToken.None);

            if (updated == 0)
            {
                // The row is gone (room deleted) or no longer Running (e.g. marked stale): stop working on it.
                state.Deleted = !await db.SimulationJobs.AnyAsync(j => j.Id == job.Id, CancellationToken.None);
                await cts.CancelAsync();
                return;
            }

            if (await db.SimulationJobs.Where(j => j.Id == job.Id).Select(j => j.CancelRequested).FirstAsync(CancellationToken.None))
            {
                state.UserCancelled = true;
                await cts.CancelAsync();
                return;
            }

            double? eta = fraction > 0.05 ? state.Elapsed.TotalSeconds * (1 - fraction) / fraction : null;
            await notifier.StatusAsync(userId, new JobStatusEvent(job.Id, job.RunId, JobStatus.Running, fraction, stage, eta), stopping);
        }
    }

    private async Task SaveResultAsync(SimulationJob job, Guid userId, string prefix, SimulationOutput output, CancellationToken ct)
    {
        foreach (var blob in output.Blobs)
            await blobs.WriteAsync($"{prefix}{blob.Name}.bin", blob.Data, ct);

        var now = clock.GetUtcNow();
        await using (var tx = await db.Database.BeginTransactionAsync(CancellationToken.None))
        {
            db.SimulationResults.Add(new SimulationResult
            {
                JobId = job.Id,
                Metadata = output.Metadata with { JobId = job.Id },
                BlobPrefix = prefix,
                TotalBytes = output.Blobs.Sum(b => b.Data.LongLength),
                CreatedAt = now,
            });

            int updated;
            try
            {
                await db.SaveChangesAsync(CancellationToken.None);
                updated = await db.SimulationJobs
                    .Where(j => j.Id == job.Id && j.Status == JobStatus.Running)
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(j => j.Status, JobStatus.Succeeded)
                        .SetProperty(j => j.Progress, 1f)
                        .SetProperty(j => j.Stage, "done")
                        .SetProperty(j => j.FinishedAt, now), CancellationToken.None);
            }
            catch (DbUpdateException)
            {
                updated = 0; // the job row was deleted meanwhile (foreign key violation)
            }

            if (updated == 0)
            {
                await tx.RollbackAsync(CancellationToken.None);
                await blobs.DeletePrefixAsync(prefix, CancellationToken.None);
                return;
            }
            await tx.CommitAsync(CancellationToken.None);
        }

        await notifier.StatusAsync(userId, new JobStatusEvent(job.Id, job.RunId, JobStatus.Succeeded, 1, "done", 0), CancellationToken.None);
        await notifier.CompletedAsync(userId, new JobCompletedEvent(job.Id, job.RunId, job.Method), CancellationToken.None);
    }

    /// <summary>Final state for a job that did not succeed. Uses CancellationToken.None: this must happen even during shutdown.</summary>
    private async Task FinishAsync(SimulationJob job, Guid userId, JobStatus status, string? error)
    {
        string stage = status == JobStatus.Cancelled ? "cancelled" : "failed";
        int updated = await db.SimulationJobs
            .Where(j => j.Id == job.Id && j.Status == JobStatus.Running)
            .ExecuteUpdateAsync(s => s
                .SetProperty(j => j.Status, status)
                .SetProperty(j => j.Stage, stage)
                .SetProperty(j => j.Error, error)
                .SetProperty(j => j.FinishedAt, clock.GetUtcNow()), CancellationToken.None);
        if (updated == 0) return;

        log.LogInformation("Job finished as {Status}: {Error}", status, error);
        await notifier.StatusAsync(userId, new JobStatusEvent(job.Id, job.RunId, status, 0, stage, null), CancellationToken.None);
        if (status == JobStatus.Failed)
            await notifier.FailedAsync(userId, new JobFailedEvent(job.Id, job.RunId, error!), CancellationToken.None);
    }

    /// <summary>
    /// Shared between the solver thread (writes progress) and the heartbeat loop (reads it).
    /// <c>IProgress&lt;T&gt;</c> is just an interface with one method, like a callback.
    /// </summary>
    private sealed class RunState : IProgress<SolverProgress>
    {
        private readonly Stopwatch _clock = Stopwatch.StartNew();
        private SolverProgress _latest = new(0, "starting");
        private readonly Lock _lock = new();

        public bool UserCancelled { get; set; }
        public bool Deleted { get; set; }
        public TimeSpan Elapsed => _clock.Elapsed;

        public (double Fraction, string Stage) Latest
        {
            get { lock (_lock) return (_latest.Fraction, _latest.Stage); }
        }

        public void Report(SolverProgress value)
        {
            lock (_lock) _latest = value;
        }
    }
}
