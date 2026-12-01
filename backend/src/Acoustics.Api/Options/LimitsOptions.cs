using System.ComponentModel.DataAnnotations;

namespace Acoustics.Api.Options;

/// <summary>Run-size and per-user limits (spec §6.7). All checks are skipped when <see cref="Enabled"/> is false.</summary>
public sealed class LimitsOptions
{
    public const string Section = "Limits";

    public bool Enabled { get; init; } = true;
    [Range(1, 100)] public int MaxActiveJobsPerUser { get; init; } = 2;
    [Range(1, long.MaxValue)] public long MaxFdtdCells { get; init; } = 60_000_000;
    [Range(1, int.MaxValue)] public int MaxRayCount { get; init; } = 1_000_000;
    [Range(0, 10)] public int MaxIsmOrder { get; init; } = 3;
    [Range(0.1, 60.0)] public double MaxIrSeconds { get; init; } = 4.0;
    [Range(1, int.MaxValue)] public int MaxHeatmapCells { get; init; } = 20_000;
    [Range(1, int.MaxValue)] public int MaxJobSeconds { get; init; } = 3600;
}
