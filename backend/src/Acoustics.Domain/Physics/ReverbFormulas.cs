using Acoustics.Domain.Geometry;

namespace Acoustics.Domain.Physics;

/// <summary>
/// Classic room-wide estimates (spec §7.7, "Room-wide"). Per band, in seconds. The frontend's
/// <c>acoustics/reverb.ts</c> implements the same formulas; both are checked against the hand-calculated cases in
/// <c>shared/reference-cases/rt60</c>.
/// </summary>
public static class ReverbFormulas
{
    /// <summary>Sabine: T = 0.161·V / (Σ Sᵢαᵢ + 4·m·V).</summary>
    public static double[] Sabine(RoomModel room, IReadOnlyList<double> airAttenuation) =>
        Sabine(room.Volume, room.AbsorptionArea, airAttenuation);

    /// <summary>Eyring: T = 0.161·V / (−S·ln(1 − ᾱ) + 4·m·V).</summary>
    public static double[] Eyring(RoomModel room, IReadOnlyList<double> airAttenuation) =>
        Eyring(room.Volume, room.TotalSurfaceArea, room.AbsorptionArea, airAttenuation);

    /// <summary>
    /// Sabine from raw values: T = 0.161·V / (A_surfaces + A_objects + 4·m·V). <paramref name="objectAbsorptionArea"/>
    /// is the equivalent absorption area of objects (m² per band), or null for none.
    /// </summary>
    public static double[] Sabine(double volume, IReadOnlyList<double> surfaceAbsorptionArea,
        IReadOnlyList<double> airAttenuation, IReadOnlyList<double>? objectAbsorptionArea = null) =>
        Enumerable.Range(0, Bands.Count)
            .Select(b => 0.161 * volume /
                (surfaceAbsorptionArea[b] + (objectAbsorptionArea?[b] ?? 0) + 4 * airAttenuation[b] * volume))
            .ToArray();

    /// <summary>
    /// Eyring from raw values: T = 0.161·V / (−S·ln(1 − ᾱ) + A_objects + 4·m·V), with ᾱ = A_surfaces / S. Objects are
    /// added outside the logarithm since they are not part of the boundary.
    /// </summary>
    public static double[] Eyring(double volume, double totalSurfaceArea, IReadOnlyList<double> surfaceAbsorptionArea,
        IReadOnlyList<double> airAttenuation, IReadOnlyList<double>? objectAbsorptionArea = null) =>
        Enumerable.Range(0, Bands.Count)
            .Select(b => 0.161 * volume /
                (-totalSurfaceArea * Math.Log(1 - surfaceAbsorptionArea[b] / totalSurfaceArea)
                 + (objectAbsorptionArea?[b] ?? 0) + 4 * airAttenuation[b] * volume))
            .ToArray();

    /// <summary>Schroeder frequency f_s = 2000·√(T_mid / V), with T_mid = mean of the 500 Hz and 1 kHz values.</summary>
    public static double SchroederFrequency(IReadOnlyList<double> reverbTimes, double volume) =>
        2000 * Math.Sqrt((reverbTimes[2] + reverbTimes[3]) / 2 / volume);
}
