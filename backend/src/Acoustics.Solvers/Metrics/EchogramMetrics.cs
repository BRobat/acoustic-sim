using Acoustics.Domain;
using Acoustics.Domain.Results;

namespace Acoustics.Solvers.Metrics;

public sealed record PointMetrics(BandMetrics Bands, double? SplTotal, double? Sti);

/// <summary>
/// Room-acoustic metrics from band echograms (spec §7.7). Both solvers use this class, so a difference between
/// their results is a difference between the methods, not between two metric implementations.
/// Echograms are p² in Pa² per time bin, laid out [band, bin]. One instance per bin count/width; thread-safe.
/// </summary>
public sealed class EchogramMetrics
{
    public const double ReferencePressure = 20e-6;

    private readonly int _nBins;
    private readonly double _binS;
    private readonly float[][] _cos, _sin; // [modulation frequency][bin], for the STI

    public EchogramMetrics(int nBins, double binSeconds)
    {
        (_nBins, _binS) = (nBins, binSeconds);
        _cos = Table(Math.Cos);
        _sin = Table(Math.Sin);

        float[][] Table(Func<double, double> f) => SpeechTransmission.ModulationHz
            .Select(hz => Enumerable.Range(0, nBins).Select(k => (float)f(2 * Math.PI * hz * (k + 0.5) * binSeconds)).ToArray())
            .ToArray();
    }

    /// <param name="echogram">[6, nBins], Pa² per bin.</param>
    /// <param name="onsetSeconds">Arrival of the first sound, or null to detect it (20 dB below the peak, as in ISO 3382).</param>
    /// <param name="noiseDb">Background noise level per band.</param>
    /// <param name="valid">Bands the method can be trusted in; the others give null.</param>
    public PointMetrics Compute(ReadOnlySpan<float> echogram, double? onsetSeconds, IReadOnlyList<double> noiseDb, ReadOnlySpan<bool> valid)
    {
        var t30 = new double?[Bands.Count];
        var edt = new double?[Bands.Count];
        var c80 = new double?[Bands.Count];
        var d50 = new double?[Bands.Count];
        var spl = new double?[Bands.Count];
        double onset = onsetSeconds ?? DetectOnset(echogram);
        double total = 0;
        bool complete = true;

        for (int b = 0; b < Bands.Count; b++)
        {
            var e = echogram.Slice(b * _nBins, _nBins);
            double sum = 0;
            foreach (float v in e) sum += v;
            if (!valid[b] || !(sum > 0)) { complete = false; continue; }

            total += sum;
            spl[b] = LevelDb(sum);
            double early50 = EnergyBefore(e, onset + 0.050), early80 = EnergyBefore(e, onset + 0.080);
            d50[b] = Math.Min(early50 / sum, 1);
            if (early80 > 0 && sum - early80 > sum * 1e-9) c80[b] = 10 * Math.Log10(early80 / (sum - early80));

            var decay = SchroederDecay(e, (int)(onset / _binS));
            edt[b] = DecayTime(decay, 0, -10);
            t30[b] = DecayTime(decay, -5, -35) ?? DecayTime(decay, -5, -25); // T20 when −35 dB isn't reached
        }

        return new PointMetrics(
            new BandMetrics(t30, edt, c80, d50, spl),
            complete ? LevelDb(total) : null,
            complete ? Sti(echogram, spl, noiseDb) : null);
    }

    private static double LevelDb(double p2) => 10 * Math.Log10(p2 / (ReferencePressure * ReferencePressure));

    private double DetectOnset(ReadOnlySpan<float> echogram)
    {
        var all = new double[_nBins];
        for (int b = 0; b < Bands.Count; b++)
            for (int k = 0; k < _nBins; k++) all[k] += echogram[b * _nBins + k];
        double threshold = all.Max() / 100;
        return Math.Max(0, Array.FindIndex(all, v => v > 0 && v >= threshold)) * _binS;
    }

    /// <summary>Energy up to time t; the bin containing t counts proportionally.</summary>
    private double EnergyBefore(ReadOnlySpan<float> e, double t)
    {
        double pos = t / _binS;
        int whole = Math.Min((int)pos, _nBins);
        double sum = 0;
        for (int k = 0; k < whole; k++) sum += e[k];
        return whole < _nBins ? sum + e[whole] * (pos - whole) : sum;
    }

    /// <summary>
    /// Backward-integrated decay in dB at the start of each bin, from the onset bin on (first value 0 dB).
    /// Simulated echograms contain no measurement noise, so nothing is subtracted. Instead, the energy missing after
    /// the end of the echogram is estimated from its last two fifths (assuming an exponential tail) and added.
    /// </summary>
    internal double[] SchroederDecay(ReadOnlySpan<float> e, int first)
    {
        first = Math.Clamp(first, 0, _nBins - 1);
        int window = (_nBins - first) / 5;
        double last = 0, previous = 0;
        for (int k = 0; k < window; k++)
        {
            last += e[_nBins - 1 - k];
            previous += e[_nBins - 1 - window - k];
        }
        double ratio = previous > 0 ? Math.Min(last / previous, 0.95) : 0;

        var decay = new double[_nBins - first];
        double sum = last * ratio / (1 - ratio);
        for (int k = _nBins - 1; k >= first; k--) decay[k - first] = sum += e[k];
        double start = decay[0];
        for (int i = 0; i < decay.Length; i++)
            decay[i] = decay[i] > 0 ? 10 * Math.Log10(decay[i] / start) : double.NegativeInfinity;
        return decay;
    }

    /// <summary>
    /// Least-squares line between two levels, extrapolated to 60 dB. The exact crossings are interpolated and included,
    /// so a very steep start (close to the source) still gives a value. Null if <paramref name="toDb"/> is never reached.
    /// </summary>
    private double? DecayTime(double[] decay, double fromDb, double toDb)
    {
        double n = 0, st = 0, sl = 0, stt = 0, stl = 0;
        void Add(double t, double l) { n++; st += t; sl += l; stt += t * t; stl += t * l; }

        bool reached = false;
        for (int i = 0; i < decay.Length; i++)
        {
            if (i > 0)
            {
                double a = decay[i - 1], b = decay[i];
                if (a > fromDb && b < fromDb) Add(Crossing(i, a, b, fromDb), fromDb);
                if (a > toDb && b <= toDb) { Add(Crossing(i, a, b, toDb), toDb); reached = true; break; }
            }
            if (decay[i] <= fromDb && decay[i] > toDb) Add(i * _binS, decay[i]);
        }
        double det = n * stt - st * st;
        if (!reached || n < 2 || det <= 0) return null;
        double slope = (n * stl - st * sl) / det; // dB per second
        return slope < 0 ? -60 / slope : null;

        double Crossing(int i, double a, double b, double level) =>
            (i - 1 + (double.IsFinite(b) ? (a - level) / (a - b) : 1)) * _binS;
    }

    /// <summary>
    /// STI, indirect method. The 8 kHz band is extrapolated: the 4 kHz echogram 6 dB lower, against the 4 kHz noise level.
    /// </summary>
    private double Sti(ReadOnlySpan<float> echogram, double?[] spl, IReadOnlyList<double> noiseDb)
    {
        int nf = SpeechTransmission.ModulationHz.Count;
        var m = new double[7, nf];
        for (int b = 0; b < 7; b++)
        {
            int src = Math.Min(b, Bands.Count - 1);
            double snr = spl[src]!.Value - (b == 6 ? 6 : 0) - noiseDb[src];
            double noise = 1 / (1 + Math.Pow(10, -snr / 10));
            var e = echogram.Slice(src * _nBins, _nBins);
            double sum = 0;
            foreach (float v in e) sum += v;
            for (int f = 0; f < nf; f++)
            {
                double re = 0, im = 0;
                float[] cos = _cos[f], sin = _sin[f];
                for (int k = 0; k < e.Length; k++) { re += e[k] * cos[k]; im += e[k] * sin[k]; }
                m[b, f] = Math.Sqrt(re * re + im * im) / sum * noise;
            }
        }
        return SpeechTransmission.Sti(m);
    }
}
