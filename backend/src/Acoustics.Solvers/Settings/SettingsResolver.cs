using System.Globalization;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Physics;
using Acoustics.Domain.Simulation;

namespace Acoustics.Solvers.Settings;

/// <summary>Limits that change the resolved settings (null = limits disabled, spec §6.7).</summary>
public sealed record ResolveLimits(double MaxIrSeconds, int MaxHeatmapCells);

public sealed record ResolvedSettings(SimulationSettings Settings, IReadOnlyList<string> Warnings);

/// <summary>Preset + overrides + automatic adjustments (spec §7.5).</summary>
public static class SettingsResolver
{
    private sealed record Preset(double FGrid, int Rays, int IsmOrder, double IrLengthS, double HeatmapSpacingM);

    private static Preset For(SimulationPreset p) => p switch
    {
        SimulationPreset.Draft => new(700, 20_000, 2, 1.0, 0.5),
        SimulationPreset.Standard => new(1500, 100_000, 3, 1.5, 0.25),
        SimulationPreset.High => new(2200, 300_000, 3, 2.0, 0.2),
        _ => throw new ArgumentOutOfRangeException(nameof(p), p, null),
    };

    public static ResolvedSettings Resolve(
        SimulationPreset presetName,
        SimulationOverrides? overrides,
        RoomGeometry geometry,
        RoomModel room,
        AnimationSettings animation,
        ResolveLimits? limits)
    {
        var preset = For(presetName);
        var o = overrides ?? new SimulationOverrides();
        var warnings = new List<string>();

        // IR length: long enough for the slowest decay (1.3 · T60), capped by the limit.
        double ir = o.IrLengthS ?? preset.IrLengthS;
        var air = Air.EnergyAttenuationPerBand(geometry.Environment.TemperatureC, geometry.Environment.HumidityPct);
        double t60 = ReverbFormulas.Eyring(room, air).Where(double.IsFinite).DefaultIfEmpty(0).Max();
        if (1.3 * t60 > ir)
        {
            ir = Math.Ceiling(1.3 * t60 * 10) / 10;
            warnings.Add(Invariant($"IR extended to {ir:0.0} s because the estimated T60 is {t60:0.00} s"));
        }
        if (limits is not null && ir > limits.MaxIrSeconds)
        {
            ir = limits.MaxIrSeconds;
            warnings.Add(Invariant($"IR capped at {ir:0.0} s (limit)"));
        }

        // Heatmap spacing: coarsened until the grid fits the cell limit.
        double spacing = o.HeatmapSpacingM ?? preset.HeatmapSpacingM;
        if (limits is not null)
        {
            double requested = spacing;
            while (HeatmapGrid.Create(geometry.Vertices, spacing).Cells > limits.MaxHeatmapCells)
                spacing = Math.Ceiling(spacing * 1.1 * 100) / 100;
            if (spacing != requested)
                warnings.Add(Invariant($"Heatmap spacing increased to {spacing:0.00} m to stay under {limits.MaxHeatmapCells} cells"));
        }

        var settings = new SimulationSettings(
            presetName,
            RayCount: o.RayCount ?? preset.Rays,
            IsmOrder: o.IsmOrder ?? preset.IsmOrder,
            IrLengthS: ir,
            FdtdGridMaxHz: o.FdtdGridMaxHz ?? preset.FGrid,
            HeatmapSpacingM: spacing,
            HeatmapHeightM: geometry.Heatmap.HeightM,
            Animation: animation);
        return new ResolvedSettings(settings, warnings);
    }

    private static string Invariant(FormattableString s) => s.ToString(CultureInfo.InvariantCulture);
}
