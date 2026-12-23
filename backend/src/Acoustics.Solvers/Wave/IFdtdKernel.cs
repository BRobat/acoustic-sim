namespace Acoustics.Solvers.Wave;

internal interface IFdtdKernel : IDisposable
{
    FdtdLayout Layout { get; }
    void Simulate(WaveRecording recording, CancellationToken ct);
}

internal sealed record WaveRecording(int Steps, Injector Source, Stencil[] Receivers, float[][] Samples,
    int Every, int[] Cells, BandRecorder ReceiverBands, BandRecorder CellBands,
    SliceRecorder Slice, double Amplitude, Action<int> Progress)
{
    public void Record(int n, FdtdSimulation sim)
    {
        for (int r = 0; r < Receivers.Length; r++) Samples[r][n] = Receivers[r].Read(sim);
        if ((n + 1) % Every == 0) Bands(n, k => sim.Pressure[Cells[k]]);
        Slice.Record(sim, n, Amplitude);
        Progress(n);
    }

    public void Bands(int n, Func<int, float> cell)
    {
        ReceiverBands.Add(r => Samples[r][n]);
        CellBands.Add(cell);
    }
}
