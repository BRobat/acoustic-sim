using Acoustics.Domain.Geometry;

namespace Acoustics.Domain.Physics;

/// <summary>Turns a source's overall level + spectrum into per-band sound power (spec §7.1).</summary>
public static class SourcePower
{
    /// <summary>Reference sound power, 1 pW.</summary>
    public const double ReferenceWatts = 1e-12;

    /// <summary>Spectrum shapes in dB relative, per band (125 Hz … 4 kHz).</summary>
    public static IReadOnlyList<double> Shape(SpectrumPreset preset) => preset switch
    {
        SpectrumPreset.Pink => [0, 0, 0, 0, 0, 0],
        SpectrumPreset.Flat => [0, 3, 6, 9, 12, 15],
        SpectrumPreset.Speech => [2.9, 2.9, -0.8, -6.8, -12.8, -18.8], // IEC 60268-16 male speech
        _ => throw new ArgumentOutOfRangeException(nameof(preset), preset, "Custom has no fixed shape"),
    };

    /// <summary>
    /// Lw_b = overall + shape_b − 10·log10(Σ 10^(shape_b/10)), so the bands add up to the overall level.
    /// For Custom, <c>BandsDb</c> is used as the shape.
    /// </summary>
    public static double[] BandLevelsDb(SourceLevel level)
    {
        var shape = level.Spectrum == SpectrumPreset.Custom
            ? level.BandsDb ?? throw new ArgumentException("A Custom spectrum needs BandsDb", nameof(level))
            : Shape(level.Spectrum);

        double sum = shape.Sum(s => Math.Pow(10, s / 10));
        double offset = level.OverallDb - 10 * Math.Log10(sum);
        return shape.Select(s => s + offset).ToArray();
    }

    /// <summary>Per-band sound power in watts.</summary>
    public static double[] BandPowersWatts(SourceLevel level) =>
        BandLevelsDb(level).Select(lw => ReferenceWatts * Math.Pow(10, lw / 10)).ToArray();
}
