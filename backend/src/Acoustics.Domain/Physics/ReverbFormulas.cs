using Acoustics.Domain.Geometry;

namespace Acoustics.Domain.Physics;

/// <summary>Classic room-wide estimates (spec §7.7, "Room-wide"). Per band, in seconds.</summary>
public static class ReverbFormulas
{
    /// <summary>Sabine: T = 0.161·V / (Σ Sᵢαᵢ + 4·m·V).</summary>
    public static double[] Sabine(RoomModel room, IReadOnlyList<double> airAttenuation) =>
        Enumerable.Range(0, Bands.Count)
            .Select(b => 0.161 * room.Volume / (room.AbsorptionArea[b] + 4 * airAttenuation[b] * room.Volume))
            .ToArray();

    /// <summary>Eyring: T = 0.161·V / (−S·ln(1 − ᾱ) + 4·m·V).</summary>
    public static double[] Eyring(RoomModel room, IReadOnlyList<double> airAttenuation) =>
        Enumerable.Range(0, Bands.Count)
            .Select(b => 0.161 * room.Volume /
                (-room.TotalSurfaceArea * Math.Log(1 - room.MeanAbsorption[b]) + 4 * airAttenuation[b] * room.Volume))
            .ToArray();

    /// <summary>Schroeder frequency f_s = 2000·√(T_mid / V), with T_mid = mean of the 500 Hz and 1 kHz values.</summary>
    public static double SchroederFrequency(IReadOnlyList<double> reverbTimes, double volume) =>
        2000 * Math.Sqrt((reverbTimes[2] + reverbTimes[3]) / 2 / volume);
}
