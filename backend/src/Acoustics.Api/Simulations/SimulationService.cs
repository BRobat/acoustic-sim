using Acoustics.Api.Options;
using Acoustics.Domain;
using Acoustics.Domain.Errors;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Results;
using Acoustics.Domain.Simulation;
using Acoustics.Domain.Validation;
using Acoustics.Infrastructure.Blobs;
using Acoustics.Infrastructure.Persistence;
using Acoustics.Infrastructure.Persistence.Entities;
using Acoustics.Solvers.Estimation;
using Acoustics.Solvers.Settings;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using static System.FormattableString;

namespace Acoustics.Api.Simulations;

public interface ISimulationService
{
    Task<EstimateResponse> EstimateAsync(Guid userId, SimulationRequest request, CancellationToken ct);
    Task<StartRunResponse> StartAsync(Guid userId, SimulationRequest request, CancellationToken ct);
    Task<IReadOnlyList<RunDto>> ListAsync(Guid userId, Guid roomId, int? versionNo, CancellationToken ct);
    Task<JobDto> GetJobAsync(Guid userId, Guid jobId, CancellationToken ct);
    Task CancelAsync(Guid userId, Guid jobId, CancellationToken ct);
    Task<ResultMetadata> GetResultAsync(Guid userId, Guid jobId, CancellationToken ct);
    Task<Stream> OpenBlobAsync(Guid userId, Guid jobId, string name, CancellationToken ct);
}

/// <summary>Simulation runs and jobs (spec §5.4, §6.2). The worker does the actual computing.</summary>
public sealed class SimulationService(
    AcousticsDbContext db,
    RoomValidator validator,
    IBlobStore blobs,
    IJobNotifier notifier,
    SolverThroughput throughput,
    IOptions<LimitsOptions> limitsOptions,
    IOptions<AnimationOptions> animationOptions,
    TimeProvider clock) : ISimulationService
{
    private const string LimitsDisabledWarning = "Limits disabled (Development)";
    private LimitsOptions Limits => limitsOptions.Value;

    public async Task<EstimateResponse> EstimateAsync(Guid userId, SimulationRequest request, CancellationToken ct)
    {
        var plan = await PlanAsync(userId, request, ct);
        return plan.Estimate;
    }

    public async Task<StartRunResponse> StartAsync(Guid userId, SimulationRequest request, CancellationToken ct)
    {
        var plan = await PlanAsync(userId, request, ct);

        if (Limits.Enabled)
        {
            if (plan.Violations.Count > 0)
            {
                var (code, message) = plan.Violations[0];
                throw new LimitExceededException(LimitKind.RunTooLarge, code, message);
            }

            int active = await db.SimulationJobs.CountAsync(
                j => j.Run!.OwnerId == userId && (j.Status == JobStatus.Queued || j.Status == JobStatus.Running), ct);
            if (active + plan.Methods.Count > Limits.MaxActiveJobsPerUser)
                throw new LimitExceededException(LimitKind.TooManyActiveJobs, ErrorCodes.LimitActiveJobs,
                    $"You can have at most {Limits.MaxActiveJobsPerUser} simulations queued or running. Wait for one to finish or cancel it.");
        }

        var now = clock.GetUtcNow();
        var run = new SimulationRun
        {
            Id = Guid.CreateVersion7(),
            RoomVersionId = plan.VersionId,
            OwnerId = userId,
            Preset = request.Preset,
            Settings = plan.Settings,
            CreatedAt = now,
            Jobs = plan.Methods.Select(m => new SimulationJob
            {
                Id = Guid.CreateVersion7(),
                Method = m,
                Status = JobStatus.Queued,
                Stage = "queued",
                CreatedAt = now,
            }).ToList(),
        };
        db.SimulationRuns.Add(run);
        await db.SaveChangesAsync(ct); // one transaction: the run and its jobs

        foreach (var job in run.Jobs)
            await notifier.StatusAsync(userId, new JobStatusEvent(job.Id, run.Id, JobStatus.Queued, 0, job.Stage, null), ct);

        return new StartRunResponse(run.Id, run.Jobs.Select(j => new JobRefDto(j.Id, j.Method, j.Status)).ToList());
    }

    public async Task<IReadOnlyList<RunDto>> ListAsync(Guid userId, Guid roomId, int? versionNo, CancellationToken ct)
    {
        var runs = await db.SimulationRuns.AsNoTracking()
            .Where(r => r.OwnerId == userId && r.RoomVersion!.RoomId == roomId)
            .Where(r => versionNo == null || r.RoomVersion!.VersionNo == versionNo)
            .OrderByDescending(r => r.CreatedAt)
            .Select(r => new
            {
                r.Id, r.RoomVersion!.RoomId, r.RoomVersion.VersionNo, r.Preset, r.CreatedAt,
                Jobs = r.Jobs.OrderBy(j => j.Method).ToList(),
            })
            .ToListAsync(ct);

        return runs.Select(r => new RunDto(r.Id, r.RoomId, r.VersionNo, r.Preset, r.CreatedAt, r.Jobs.Select(ToDto).ToList()))
            .ToList();
    }

    public async Task<JobDto> GetJobAsync(Guid userId, Guid jobId, CancellationToken ct) =>
        ToDto(await OwnedJobs(userId).AsNoTracking().FirstOrDefaultAsync(j => j.Id == jobId, ct)
            ?? throw new NotFoundException("Job", jobId));

    public async Task CancelAsync(Guid userId, Guid jobId, CancellationToken ct)
    {
        var job = await OwnedJobs(userId).AsNoTracking().FirstOrDefaultAsync(j => j.Id == jobId, ct)
            ?? throw new NotFoundException("Job", jobId);

        // A queued job is cancelled right away. The WHERE on status makes this safe against the worker
        // claiming it at the same moment: then 0 rows change and we fall through to the Running case.
        int cancelled = await db.SimulationJobs
            .Where(j => j.Id == jobId && j.Status == JobStatus.Queued)
            .ExecuteUpdateAsync(s => s
                .SetProperty(j => j.Status, JobStatus.Cancelled)
                .SetProperty(j => j.Stage, "cancelled")
                .SetProperty(j => j.FinishedAt, clock.GetUtcNow()), ct);
        if (cancelled > 0)
        {
            await notifier.StatusAsync(userId, new JobStatusEvent(jobId, job.RunId, JobStatus.Cancelled, job.Progress, "cancelled", null), ct);
            return;
        }

        // A running job is only flagged; the worker notices within ~0.5 s and stops the solver.
        // Already finished jobs: nothing to do (still 202).
        await db.SimulationJobs
            .Where(j => j.Id == jobId && j.Status == JobStatus.Running)
            .ExecuteUpdateAsync(s => s.SetProperty(j => j.CancelRequested, true), ct);
    }

    public async Task<ResultMetadata> GetResultAsync(Guid userId, Guid jobId, CancellationToken ct) =>
        await OwnedJobs(userId).AsNoTracking()
            .Where(j => j.Id == jobId && j.Status == JobStatus.Succeeded && j.Result != null)
            .Select(j => j.Result!.Metadata)
            .FirstOrDefaultAsync(ct)
        ?? throw new NotFoundException("Result", jobId);

    public async Task<Stream> OpenBlobAsync(Guid userId, Guid jobId, string name, CancellationToken ct)
    {
        var result = await OwnedJobs(userId).AsNoTracking()
            .Where(j => j.Id == jobId && j.Result != null)
            .Select(j => new { j.Result!.BlobPrefix, j.Result.Metadata })
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException("Result", jobId);

        // Only names listed in the metadata are served, so the name can't be used to reach other files.
        if (!result.Metadata.Blobs.Any(b => b.Name == name))
            throw new NotFoundException("Blob", name);

        try
        {
            return await blobs.OpenReadAsync($"{result.BlobPrefix}{name}.bin", ct);
        }
        catch (FileNotFoundException)
        {
            throw new NotFoundException("Blob", name);
        }
    }

    private IQueryable<SimulationJob> OwnedJobs(Guid userId) => db.SimulationJobs.Where(j => j.Run!.OwnerId == userId);

    private static JobDto ToDto(SimulationJob j) =>
        new(j.Id, j.RunId, j.Method, j.Status, j.Progress, j.Stage, j.Error, j.CreatedAt, j.StartedAt, j.FinishedAt);

    private sealed record Plan(
        Guid VersionId,
        IReadOnlyList<SimulationMethod> Methods,
        SimulationSettings Settings,
        EstimateResponse Estimate,
        IReadOnlyList<(string Code, string Message)> Violations);

    /// <summary>
    /// Shared by estimate and start: load + validate the version, resolve settings (§7.5),
    /// estimate the cost (§7.6) and collect limit violations (§6.7).
    /// </summary>
    private async Task<Plan> PlanAsync(Guid userId, SimulationRequest request, CancellationToken ct)
    {
        var version = await db.RoomVersions.AsNoTracking()
            .Where(v => v.RoomId == request.RoomId && v.VersionNo == request.VersionNo)
            .Where(v => db.Rooms.Any(r => r.Id == request.RoomId && r.OwnerId == userId))
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException("Room version", $"{request.RoomId}/{request.VersionNo}");

        var materials = version.MaterialsSnapshot.ToDictionary(m => m.Id);
        validator.ValidateOrThrow(version.Geometry, materials); // rules may have changed since the version was saved
        var room = RoomModel.Build(version.Geometry, materials);

        var methods = request.Methods.Distinct().Order().ToList();
        var o = request.Overrides;
        var overrides = o is null ? null : new SimulationOverrides(o.RayCount, o.IsmOrder, o.IrLengthS, o.FdtdGridMaxHz, o.HeatmapSpacingM);
        var a = animationOptions.Value;
        var resolved = SettingsResolver.Resolve(
            request.Preset, overrides, version.Geometry, room,
            new AnimationSettings(a.FrameIntervalMs, a.MaxSeconds, a.MaxSliceResolution, a.RayPaths),
            Limits.Enabled ? new ResolveLimits(Limits.MaxIrSeconds, Limits.MaxHeatmapCells) : null);
        var settings = resolved.Settings;

        var violations = new List<(string, string)>();
        WaveEstimateDto? wave = null;
        GeometricEstimateDto? geometric = null;

        if (methods.Contains(SimulationMethod.Wave))
        {
            var cost = CostEstimator.Wave(version.Geometry, settings, throughput);
            bool ok = !Limits.Enabled || cost.Cells <= Limits.MaxFdtdCells;
            if (!ok)
                violations.Add((ErrorCodes.LimitFdtdCells,
                    Invariant($"The wave simulation needs {cost.Cells:N0} grid cells; the limit is {Limits.MaxFdtdCells:N0}. Lower the FDTD frequency or use a smaller preset.")));
            wave = new WaveEstimateDto(cost.GridDx, cost.Cells, cost.MemoryMb, cost.Steps, cost.EstSeconds, cost.ValidUpToHz, cost.ApproximateGeometry, ok);
        }

        if (methods.Contains(SimulationMethod.Geometric))
        {
            var cost = CostEstimator.Geometric(version.Geometry, room, settings, throughput);
            bool raysOk = !Limits.Enabled || cost.Rays <= Limits.MaxRayCount;
            bool ismOk = !Limits.Enabled || settings.IsmOrder <= Limits.MaxIsmOrder;
            if (!raysOk)
                violations.Add((ErrorCodes.LimitRayCount, Invariant($"{cost.Rays:N0} rays requested; the limit is {Limits.MaxRayCount:N0}.")));
            if (!ismOk)
                violations.Add((ErrorCodes.LimitIsmOrder, $"Image-source order {settings.IsmOrder} requested; the limit is {Limits.MaxIsmOrder}."));
            geometric = new GeometricEstimateDto(cost.Rays, cost.IsmImages, cost.EstSeconds, raysOk && ismOk);
        }

        var warnings = resolved.Warnings.Concat(violations.Select(v => v.Item2)).ToList(); // say which limit is exceeded
        if (!Limits.Enabled) warnings.Add(LimitsDisabledWarning);

        return new Plan(version.Id, methods, settings, new EstimateResponse(wave, geometric, warnings), violations);
    }
}
