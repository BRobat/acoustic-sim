namespace Acoustics.Domain;

/// <summary>The 6 octave bands used everywhere (spec §7.1). Index b = 0…5.</summary>
public static class Bands
{
    public const int Count = 6;

    /// <summary>Nominal centre frequencies in Hz.</summary>
    public static IReadOnlyList<double> CentersHz { get; } = [125, 250, 500, 1000, 2000, 4000];
}
