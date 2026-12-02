using Acoustics.Domain;
using Acoustics.Solvers.Metrics;

namespace Acoustics.Solvers.Tests;

/// <summary>The metrics of a perfect exponential decay are known exactly.</summary>
public sealed class EchogramMetricsTests
{
    private static readonly double[] Quiet = [-100, -100, -100, -100, -100, -100];
    private static readonly bool[] AllValid = [true, true, true, true, true, true];

    private static float[] Exponential(double t60, int nBins, double binS)
    {
        double tau = t60 / (6 * Math.Log(10));
        var e = new float[Bands.Count * nBins];
        for (int b = 0; b < Bands.Count; b++)
            for (int k = 0; k < nBins; k++)
                e[b * nBins + k] = (float)(Math.Exp(-k * binS / tau) - Math.Exp(-(k + 1) * binS / tau));
        return e;
    }

    [Theory]
    [InlineData(0.5, 1500, 0.001)]
    [InlineData(2.0, 3000, 0.001)]
    [InlineData(2.0, 1400, 0.001)] // echogram ends at −42 dB: the truncation correction matters
    [InlineData(1.0, 500, 0.004)]  // wide bins, as used for large heatmaps
    public void Exponential_decay(double t60, int nBins, double binS)
    {
        var m = new EchogramMetrics(nBins, binS).Compute(Exponential(t60, nBins, binS), 0, Quiet, AllValid);
        double tau = t60 / (6 * Math.Log(10));

        Assert.Equal(t60, m.Bands.T30[2]!.Value, t60 * 0.01);
        Assert.Equal(t60, m.Bands.Edt[2]!.Value, t60 * 0.01);
        Assert.Equal(10 * Math.Log10(Math.Exp(0.08 / tau) - 1), m.Bands.C80[2]!.Value, 0.05);
        Assert.Equal(1 - Math.Exp(-0.05 / tau), m.Bands.D50[2]!.Value, 0.005);

        // Same modulation in every band: m(F) = 1/√(1 + (2πFτ)²), and STI = the average transmission index.
        double sti = SpeechTransmission.ModulationHz
            .Select(f => 1 / Math.Sqrt(1 + Math.Pow(2 * Math.PI * f * tau, 2)))
            .Average(mf => (Math.Clamp(10 * Math.Log10(mf / (1 - mf)), -15, 15) + 15) / 30);
        Assert.Equal(sti, m.Sti!.Value, 0.01);
    }

    [Fact]
    public void Level_is_relative_to_20_micropascal_and_noise_lowers_the_sti()
    {
        var e = Exponential(0.5, 1500, 0.001); // adds up to 1 Pa² per band
        var metrics = new EchogramMetrics(1500, 0.001);
        var m = metrics.Compute(e, 0, Quiet, AllValid);
        Assert.Equal(93.98, m.Bands.Spl[0]!.Value, 0.01);
        Assert.Equal(93.98 + 7.78, m.SplTotal!.Value, 0.01);

        var noisy = metrics.Compute(e, 0, Enumerable.Repeat(94.0, 6).ToArray(), AllValid);
        Assert.True(noisy.Sti < m.Sti - 0.2);
    }

    [Fact]
    public void Invalid_or_silent_bands_give_null()
    {
        var m = new EchogramMetrics(1500, 0.001).Compute(Exponential(0.5, 1500, 0.001), null, Quiet, [true, true, true, true, false, false]);
        Assert.Null(m.Bands.T30[4]);
        Assert.Null(m.Sti);
        Assert.Null(m.SplTotal);
        Assert.NotNull(m.Bands.T30[0]);

        var silent = new EchogramMetrics(100, 0.001).Compute(new float[600], null, Quiet, AllValid);
        Assert.All(silent.Bands.Spl, v => Assert.Null(v));
    }
}
