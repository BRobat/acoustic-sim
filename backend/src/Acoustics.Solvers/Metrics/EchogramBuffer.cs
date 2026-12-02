using Acoustics.Domain;

namespace Acoustics.Solvers.Metrics;

/// <summary>
/// Band echograms of many detectors, shared by all threads. One buffer per thread would need tens of GB for a large
/// heatmap, so deposits take a lock chosen by detector index instead; two threads rarely want the same one.
/// </summary>
internal sealed class EchogramBuffer
{
    private readonly float[][] _data; // [detector][band · bins + bin]
    private readonly Lock[] _locks = Enumerable.Range(0, 256).Select(_ => new Lock()).ToArray();

    public int Bins { get; }
    public double BinSeconds { get; }

    public EchogramBuffer(int detectors, int bins, double binSeconds)
    {
        (Bins, BinSeconds) = (bins, binSeconds);
        _data = new float[detectors][];
        for (int i = 0; i < detectors; i++) _data[i] = new float[Bands.Count * bins];
    }

    public float[] this[int detector] => _data[detector];

    /// <summary>Adds energy spread evenly over a time span. No lock: only for callers that own the detector.</summary>
    public void AddSpan(int detector, int band, double from, double to, double energy)
    {
        var data = _data[detector];
        from = Math.Max(from / BinSeconds, 0); // anything before t = 0 goes into the first bin
        to = Math.Max(to / BinSeconds, from + 1e-6);
        energy /= to - from;
        for (int k = (int)from; k < to && k < Bins; k++)
            data[band * Bins + k] += (float)(energy * (Math.Min(to, k + 1) - Math.Max(from, k)));
    }

    public void Add(int detector, double seconds, ReadOnlySpan<float> energy, float factor)
    {
        int bin = (int)(seconds / BinSeconds);
        if (bin >= Bins) return;
        var data = _data[detector];
        lock (_locks[detector & 255])
            for (int b = 0; b < Bands.Count; b++) data[b * Bins + bin] += energy[b] * factor;
    }
}
