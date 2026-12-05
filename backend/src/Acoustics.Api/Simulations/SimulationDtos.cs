using System.ComponentModel.DataAnnotations;
using Acoustics.Domain;

namespace Acoustics.Api.Simulations;

/// <summary>Body of POST /api/simulations and POST /api/simulations/estimate (spec §5.4).</summary>
public sealed record SimulationRequest(
    Guid RoomId,
    [Range(1, int.MaxValue)] int VersionNo,
    [Required, Length(1, 2)] IReadOnlyList<SimulationMethod> Methods,
    SimulationPreset Preset,
    OverridesRequest? Overrides = null);

public sealed record OverridesRequest(
    [Range(1, 100_000_000)] int? RayCount = null,
    [Range(0, 20)] int? IsmOrder = null,
    [Range(0.05, 60.0)] double? IrLengthS = null,
    [Range(50.0, 20_000.0)] double? FdtdGridMaxHz = null,
    [Range(0.05, 5.0)] double? HeatmapSpacingM = null);

/// <summary>Null for a method that was not requested.</summary>
public sealed record EstimateResponse(WaveEstimateDto? Wave, GeometricEstimateDto? Geometric, IReadOnlyList<string> Warnings);

public sealed record WaveEstimateDto(
    double GridDx, long Cells, double MemoryMb, long Steps, double EstSeconds, double ValidUpToHz, bool ApproximateGeometry,
    bool WithinLimits);

public sealed record GeometricEstimateDto(int Rays, long IsmImages, double EstSeconds, bool WithinLimits);

/// <summary>The server's run limits (spec §6.7), for display. Not enforced when <c>Enabled</c> is false.</summary>
public sealed record LimitsDto(
    bool Enabled, int MaxActiveJobsPerUser, long MaxFdtdCells, int MaxRayCount, int MaxIsmOrder,
    double MaxIrSeconds, int MaxHeatmapCells, int MaxJobSeconds);

public sealed record StartRunResponse(Guid RunId, IReadOnlyList<JobRefDto> Jobs);

public sealed record JobRefDto(Guid JobId, SimulationMethod Method, JobStatus Status);

public sealed record JobDto(
    Guid JobId,
    Guid RunId,
    SimulationMethod Method,
    JobStatus Status,
    double Progress,
    string Stage,
    string? Error,
    DateTimeOffset CreatedAt,
    DateTimeOffset? StartedAt,
    DateTimeOffset? FinishedAt);

public sealed record RunDto(
    Guid RunId, Guid RoomId, int VersionNo, SimulationPreset Preset, DateTimeOffset CreatedAt, IReadOnlyList<JobDto> Jobs);
