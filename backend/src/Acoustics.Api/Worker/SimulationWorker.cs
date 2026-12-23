using Acoustics.Api.Options;
using Acoustics.Api.Simulations;
using Acoustics.Domain;
using Acoustics.Infrastructure.Jobs;
using Acoustics.Solvers.Estimation;
using Acoustics.Solvers.Geometric;
using Acoustics.Solvers.Wave;
using Microsoft.Extensions.Options;

namespace Acoustics.Api.Worker;

/// <summary>
/// The background worker (spec §6.3–6.5): a hosted service the app starts and stops with itself.
/// Runs <c>Worker:Concurrency</c> claim loops plus a stale-job sweep that runs every minute.
/// </summary>
public sealed class SimulationWorker(
    IServiceScopeFactory scopes,
    IOptions<WorkerOptions> options,
    SolverThroughput throughput,
    WaveExecution wave,
    TimeProvider clock,
    ILogger<SimulationWorker> log) : BackgroundService
{
    private static readonly TimeSpan SweepInterval = TimeSpan.FromMinutes(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var o = options.Value;
        if (!o.Enabled)
        {
            log.LogInformation("Simulation worker is disabled (Worker:Enabled = false)");
            return;
        }

        log.LogInformation("Simulation worker started with {Concurrency} loop(s)", o.Concurrency);
        await MeasureSpeedAsync(stoppingToken);
        var loops = Enumerable.Range(0, o.Concurrency)
            .Select(i => ClaimLoopAsync($"{Environment.MachineName}:{Environment.ProcessId}:{i}", stoppingToken))
            .Append(SweepLoopAsync(stoppingToken));
        await Task.WhenAll(loops);
    }

    /// <summary>Calibrate before the first job, so a running simulation can't distort it.</summary>
    private async Task MeasureSpeedAsync(CancellationToken stoppingToken)
    {
        try
        {
            await Task.Factory.StartNew(
                () =>
                {
                    throughput.RayReflectionsPerSecond = RayBenchmark.ReflectionsPerSecond(stoppingToken);
                    throughput.CellUpdatesPerSecond = wave.Calibrate(stoppingToken);
                    throughput.WaveExecution = wave;
                },
                stoppingToken, TaskCreationOptions.LongRunning, TaskScheduler.Default);
            log.LogInformation("Solver speed: {Reflections:0} M ray reflections/s, {Cells:0} M FDTD cell updates/s",
                throughput.RayReflectionsPerSecond / 1e6, throughput.CellUpdatesPerSecond / 1e6);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogWarning(e, "Speed benchmark failed; estimates use typical values");
        }
    }

    private async Task ClaimLoopAsync(string workerId, CancellationToken stoppingToken)
    {
        var poll = TimeSpan.FromMilliseconds(options.Value.PollIntervalMs);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                if (!await TryRunNextAsync(workerId, stoppingToken))
                    await Task.Delay(poll, clock, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception e)
            {
                // E.g. the database is briefly unreachable. Log, wait, try again; never let the loop die.
                log.LogError(e, "Worker loop error");
                await Task.Delay(poll, clock, stoppingToken).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
            }
        }
    }

    private async Task<bool> TryRunNextAsync(string workerId, CancellationToken stoppingToken)
    {
        // One DI scope per job, like one per HTTP request: its own DbContext, disposed afterwards.
        await using var scope = scopes.CreateAsyncScope();
        var queue = scope.ServiceProvider.GetRequiredService<IJobQueue>();
        var job = await queue.TryClaimAsync(workerId, clock.GetUtcNow(), stoppingToken);
        if (job is null) return false;

        await scope.ServiceProvider.GetRequiredService<JobRunner>().RunAsync(job, stoppingToken);
        return true;
    }

    private async Task SweepLoopAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(SweepInterval, clock);
        do
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var queue = scope.ServiceProvider.GetRequiredService<IJobQueue>();
                var notifier = scope.ServiceProvider.GetRequiredService<IJobNotifier>();
                var now = clock.GetUtcNow();
                var stale = await queue.FailStaleAsync(now.AddSeconds(-options.Value.StaleAfterSeconds), now, stoppingToken);
                foreach (var j in stale)
                {
                    log.LogWarning("Job {JobId} had no heartbeat for {Seconds} s and was marked Failed", j.JobId, options.Value.StaleAfterSeconds);
                    await notifier.StatusAsync(j.OwnerId, new JobStatusEvent(j.JobId, j.RunId, JobStatus.Failed, 0, "failed", null), stoppingToken);
                    await notifier.FailedAsync(j.OwnerId, new JobFailedEvent(j.JobId, j.RunId, JobQueue.StaleError), stoppingToken);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception e)
            {
                log.LogError(e, "Stale job sweep failed");
            }
        }
        while (await NextTickAsync(timer, stoppingToken));
    }

    /// <summary>Waits for the next timer tick; false when the app is shutting down.</summary>
    private static async Task<bool> NextTickAsync(PeriodicTimer timer, CancellationToken ct)
    {
        try { return await timer.WaitForNextTickAsync(ct); }
        catch (OperationCanceledException) { return false; }
    }
}
