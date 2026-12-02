namespace Acoustics.Solvers.Metrics;

/// <summary>
/// Speech Transmission Index from modulation transfer values (IEC 60268-16, indirect method, male weights).
/// Shared by every method: they only differ in how they compute m(F) per band.
/// </summary>
public static class SpeechTransmission
{
    /// <summary>The 14 modulation frequencies, 0.63–12.5 Hz in 1/3-octave steps.</summary>
    public static IReadOnlyList<double> ModulationHz { get; } =
        [0.63, 0.8, 1.0, 1.25, 1.6, 2.0, 2.5, 3.15, 4.0, 5.0, 6.3, 8.0, 10.0, 12.5];

    // Octave bands 125 Hz … 8 kHz. The 8 kHz band is extrapolated from 4 kHz by the caller (spec §7.7).
    private static readonly double[] Alpha = [0.085, 0.127, 0.230, 0.233, 0.309, 0.224, 0.173];
    private static readonly double[] Beta = [0.085, 0.078, 0.065, 0.011, 0.047, 0.095];

    /// <summary>
    /// <paramref name="m"/>[band, F]: 7 bands (125 Hz–8 kHz) × 14 modulation frequencies, each in [0, 1],
    /// already including the noise reduction factor.
    /// </summary>
    public static double Sti(double[,] m)
    {
        var mti = new double[7];
        for (int b = 0; b < 7; b++)
        {
            double sum = 0;
            for (int f = 0; f < ModulationHz.Count; f++)
            {
                double mf = Math.Clamp(m[b, f], 1e-6, 1 - 1e-6);
                double snrEff = Math.Clamp(10 * Math.Log10(mf / (1 - mf)), -15, 15);
                sum += (snrEff + 15) / 30; // transmission index
            }
            mti[b] = sum / ModulationHz.Count;
        }

        double sti = 0;
        for (int b = 0; b < 7; b++) sti += Alpha[b] * mti[b];
        for (int b = 0; b < 6; b++) sti -= Beta[b] * Math.Sqrt(mti[b] * mti[b + 1]);
        return Math.Clamp(sti, 0, 1);
    }
}
