namespace Acoustics.Domain.Simulation;

/// <summary>
/// The fully resolved settings of one run: preset + overrides + automatic adjustments (spec §7.5).
/// Stored with the run (<c>simulation_runs.settings</c>) and echoed in the result metadata.
/// </summary>
public sealed record SimulationSettings(
    SimulationPreset Preset,
    int RayCount,
    int IsmOrder,
    double IrLengthS,
    double FdtdGridMaxHz,
    double HeatmapSpacingM,
    double HeatmapHeightM,
    AnimationSettings Animation);

/// <summary>Animation output settings (from the <c>Animation</c> config section).</summary>
public sealed record AnimationSettings(double FrameIntervalMs, double MaxSeconds, int MaxSliceResolution, int RayPaths);

/// <summary>Per-run overrides of preset values (spec §5.4). Null means "use the preset".</summary>
public sealed record SimulationOverrides(
    int? RayCount = null,
    int? IsmOrder = null,
    double? IrLengthS = null,
    double? FdtdGridMaxHz = null,
    double? HeatmapSpacingM = null);
