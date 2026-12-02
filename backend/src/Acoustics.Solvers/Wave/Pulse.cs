using System.Numerics;
using Acoustics.Domain;
using Acoustics.Solvers.Estimation;
using Acoustics.Solvers.Metrics;

namespace Acoustics.Solvers.Wave;

/// <summary>
/// The injected source signal and how to undo it (spec §7.4).
/// The signal is the derivative of a Gaussian: it has no DC part (which would stay in a rigid room forever) and almost
/// nothing above f_grid. A monopole s added to the pressure of one cell radiates, in free field,
/// p(r, t) = Δ³/(c²Δt) · s'(t − r/c) / (4πr). Dividing a recording's spectrum by that of Δ³/(4πc²Δt)·s' therefore gives
/// g(t), the response for which free field is exactly δ(t − r/c)/r.
/// </summary>
internal sealed class Pulse
{
    private readonly double _sigma, _strength, _fGrid;

    /// <summary>Time of the pulse's centre. This is the moment of emission, t = 0 in the results.</summary>
    public double Centre { get; }

    public Pulse(FdtdGrid grid, double fGrid, double c)
    {
        _fGrid = fGrid;
        _sigma = Math.Sqrt(2 * 2.5 * Math.Log(10)) / (2 * Math.PI * fGrid); // Gaussian spectrum −50 dB at f_grid
        Centre = 6 * _sigma;
        _strength = Math.Pow(grid.Dx, 3) / (c * c * grid.Dt) / (4 * Math.PI);
    }

    public double At(double t)
    {
        double u = (t - Centre) / _sigma;
        return -u * Math.Exp((1 - u * u) / 2); // peak = 1
    }

    /// <summary>Largest free-field pressure at 1 m, in simulation units (for scaling the animation).</summary>
    public double PeakAt1M => _strength * Math.Sqrt(Math.E) / _sigma;

    /// <summary>1 / spectrum of the free-field pressure at 1 m, relative to the pulse's centre. Real, because the pulse is symmetric.</summary>
    private double Inverse(double f)
    {
        double w = 2 * Math.PI * f * _sigma;
        return -1 / (_strength * Math.Sqrt(2 * Math.PI * Math.E) * w * w * Math.Exp(-w * w / 2)); // jω · (jω · Gaussian)
    }

    /// <summary>Fades out between 0.95 and 1.1 f_grid: above that the recording holds no signal to recover.</summary>
    private double Taper(double f) => Fade(f, 1.1 * _fGrid, 0.95 * _fGrid);

    private static double Fade(double f, double zeroAt, double oneAt) =>
        0.5 - 0.5 * Math.Cos(Math.PI * Math.Clamp((f - zeroAt) / (oneAt - zeroAt), 0, 1));

    /// <summary>
    /// FIR filter for one octave band: undoes the pulse and applies a 3rd-order Butterworth band-pass forwards and
    /// backwards (zero phase, so nothing is delayed). Scaled so that free field at 1 m gives a total energy ∫y²dt of 1.
    /// Taps run from −half to +half samples.
    /// </summary>
    public double[] BandFilter(double centreHz, double sampleRate, int half)
    {
        const double df = 1;
        double f1 = centreHz / Math.Sqrt(2), f2 = centreHz * Math.Sqrt(2);
        int nf = (int)(Math.Min(1.1 * _fGrid, sampleRate / 2) / df);
        var band = new double[nf];
        for (int i = 1; i < nf; i++)
        {
            double f = i * df, x = (f * f - centreHz * centreHz) / (f * (f2 - f1));
            band[i] = Taper(f) / (1 + Math.Pow(x, 6)); // |H|² of one pass = amplitude of both passes
        }
        double norm = Math.Sqrt(2 * df * band.Sum(h => h * h));

        var taps = new double[2 * half + 1];
        for (int m = 0; m <= half; m++)
        {
            double sum = 0;
            for (int i = 1; i < nf; i++) sum += band[i] * Inverse(i * df) * Math.Cos(2 * Math.PI * i * df * m / sampleRate);
            double window = Fade(m, half + 1, 0.75 * half);
            taps[half + m] = taps[half - m] = 2 * df * sum / norm / sampleRate * window;
        }
        return taps;
    }

    /// <summary>
    /// The broadband impulse response from a recording made after every step (sample i at time (i + 1)·Δt).
    /// Scaled so that Σh² is 1/r² in free field, like the echograms.
    /// </summary>
    public double[] ImpulseResponse(float[] recording, double dt, int length, double validUpTo)
    {
        var fft = new Fft(recording.Length + (int)(0.1 / dt));
        var x = new Complex[fft.Length];
        for (int i = 0; i < recording.Length; i++) x[i] = recording[i];
        fft.Transform(x);

        double low = Math.Min(63, validUpTo / 2), high = Math.Min(1.2 * validUpTo, 0.95 * _fGrid);
        double bandwidth = 0, df = 1 / (fft.Length * dt);
        for (int k = 0; k <= fft.Length / 2; k++)
        {
            double f = k * df, w = k == 0 ? 0 : Fade(f, 0.7 * low, low) * Fade(f, high, validUpTo);
            bandwidth += 2 * w * w * df;
            // The phase factor moves the pulse's centre to t = 0.
            x[k] *= w > 0 ? Complex.FromPolarCoordinates(w * Inverse(f), 2 * Math.PI * f * (Centre - dt)) : 0;
            if (k > 0 && k < fft.Length / 2) x[fft.Length - k] = Complex.Conjugate(x[k]);
        }
        fft.Transform(x, inverse: true);
        // x is now g(t). In free field at 1 m, ∫g²dt is the filter's bandwidth.
        double scale = Math.Sqrt(dt / bandwidth);
        return x.Take(length).Select(v => v.Real * scale).ToArray();
    }
}

/// <summary>
/// Turns pressure recordings into band echograms while the simulation runs, so the recordings of thousands of heatmap
/// cells never have to be kept. Works on blocks with FFTs ("overlap-save"); receivers and cells use the same code.
/// </summary>
internal sealed class BandRecorder
{
    private const double HalfLengthS = 0.08; // the 125 Hz band filter has faded below −60 dB by then

    private readonly EchogramBuffer _target;
    private readonly double[] _scale;         // per band: Pa² per unit of free-field energy
    private readonly float[][] _blocks;       // [point][sample], starts with the last 2·half samples of the previous block
    private readonly (int Band, double[] Spectrum)[] _filters;
    private readonly Fft _fft;
    private readonly double _sampleTime, _centre;
    private readonly int _half;
    private int _filled;
    private long _blockStart; // index of the block's first sample

    /// <summary>The simulation must run this much longer than the IR, so the filters see the end of it completely.</summary>
    public static double ExtraSeconds(Pulse pulse) => pulse.Centre + HalfLengthS;

    public BandRecorder(EchogramBuffer target, int points, Pulse pulse, double sampleTime, bool[] valid, double[] scale)
    {
        (_target, _scale, _sampleTime, _centre) = (target, scale, sampleTime, pulse.Centre);
        _half = (int)Math.Ceiling(HalfLengthS / sampleTime);
        _fft = new Fft(8 * _half);
        _blocks = new float[points][];
        for (int i = 0; i < points; i++) _blocks[i] = new float[_fft.Length];
        _filled = 2 * _half;
        _blockStart = -2 * _half;

        _filters = Enumerable.Range(0, Bands.Count).Where(b => valid[b]).Select(b =>
        {
            var taps = pulse.BandFilter(Bands.CentersHz[b], 1 / sampleTime, _half);
            var x = new Complex[_fft.Length];
            for (int m = -_half; m <= _half; m++) x[(m + _fft.Length) % _fft.Length] = taps[m + _half];
            _fft.Transform(x);
            return (b, x.Select(v => v.Real).ToArray()); // symmetric taps → real spectrum
        }).ToArray();
    }

    /// <summary>Stores one sample of every point; <paramref name="sample"/> reads it from the field.</summary>
    public void Add(Func<int, float> sample)
    {
        for (int i = 0; i < _blocks.Length; i++) _blocks[i][_filled] = sample(i);
        if (++_filled == _fft.Length) Process();
    }

    /// <summary>Processes what is left after the last sample.</summary>
    public void Finish()
    {
        foreach (var block in _blocks) Array.Clear(block, _filled, _fft.Length - _filled);
        Process();
    }

    private void Process()
    {
        int n = _fft.Length;
        // The filters are real, so two signals fit into one complex FFT: one as real part, one as imaginary part.
        SolverThreads.For((_blocks.Length + 1) / 2, CancellationToken.None, pair =>
        {
            float[] a = _blocks[2 * pair];
            float[]? b = 2 * pair + 1 < _blocks.Length ? _blocks[2 * pair + 1] : null;
            var x = new Complex[n];
            for (int i = 0; i < n; i++) x[i] = new Complex(a[i], b?[i] ?? 0);
            _fft.Transform(x);
            var y = new Complex[n];
            foreach (var (band, spectrum) in _filters)
            {
                for (int i = 0; i < n; i++) y[i] = x[i] * spectrum[i];
                _fft.Transform(y, inverse: true);
                // Only the middle is free of wrap-around; the next block covers the rest.
                for (int i = _half; i < n - _half; i++)
                {
                    double t = (_blockStart + i + 1) * _sampleTime - _centre;
                    _target.AddSpan(2 * pair, band, t - _sampleTime / 2, t + _sampleTime / 2, y[i].Real * y[i].Real * _sampleTime * _scale[band]);
                    if (b is not null)
                        _target.AddSpan(2 * pair + 1, band, t - _sampleTime / 2, t + _sampleTime / 2, y[i].Imaginary * y[i].Imaginary * _sampleTime * _scale[band]);
                }
            }
            foreach (var block in b is null ? [a] : new[] { a, b }) Array.Copy(block, n - 2 * _half, block, 0, 2 * _half);
        });
        _blockStart += n - 2 * _half;
        _filled = 2 * _half;
    }
}
