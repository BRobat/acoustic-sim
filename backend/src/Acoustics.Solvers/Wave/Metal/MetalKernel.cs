using System.Diagnostics;
using System.Runtime.InteropServices;

namespace Acoustics.Solvers.Wave;

internal sealed class MetalException(string message) : Exception(message);

internal sealed unsafe partial class MetalKernel : IFdtdKernel
{
    internal sealed record Device(string Name, long MaxBuffer, long Budget);
    private static readonly Lazy<Device> Hardware = new(Initialize);
    public static Device Gpu => Hardware.Value;
    private const string Library = "AcousticMetal";
    [LibraryImport(Library, EntryPoint = "wave_init", StringMarshalling = StringMarshalling.Utf8)]
    private static partial nint Init(string source, out long maxBuffer, out long budget);
    [LibraryImport(Library, EntryPoint = "wave_error")]
    private static partial nint Error();
    [LibraryImport(Library, EntryPoint = "wave_create")]
    private static partial nint Create();
    [LibraryImport(Library, EntryPoint = "wave_free")]
    private static partial void Free(nint handle);
    [LibraryImport(Library, EntryPoint = "wave_buffer")]
    private static partial nint Allocate(nint handle, int index, nuint bytes);
    [LibraryImport(Library, EntryPoint = "wave_run")]
    private static partial int Run(nint handle, Batch batch, int steps, int* frames, int sourceMode);

    [StructLayout(LayoutKind.Sequential)]
    private struct Batch
    {
        public int First, Sx, Sz, Count;
        public float Lambda;
        public int Receivers, Cells, Every, Pixels, Width, Factor, Nz;
        public int Step, Offset, Frame;
    }

    private static MetalException Failure() => new(Marshal.PtrToStringUTF8(Error()) ?? "Metal failure");

    private static Device Initialize()
    {
        if (!OperatingSystem.IsMacOSVersionAtLeast(15) || RuntimeInformation.ProcessArchitecture != Architecture.Arm64)
            throw new MetalException("Metal requires native Apple Silicon on macOS 15 or newer.");
        using var stream = typeof(MetalKernel).Assembly.GetManifestResourceStream("Step.metal")
            ?? throw new MetalException("Metal support was excluded from this build.");
        using var reader = new StreamReader(stream);
        try
        {
            var name = Init(reader.ReadToEnd(), out long max, out long budget);
            if (name == 0) throw Failure();
            return new Device(Marshal.PtrToStringUTF8(name)!, max, budget);
        }
        catch (Exception e) when (e is DllNotFoundException or EntryPointNotFoundException or BadImageFormatException)
        {
            throw new MetalException(e.Message);
        }
    }

    public FdtdLayout Layout { get; }
    private nint _handle;
    private readonly nint[] _buffers = new nint[13];
    private readonly long[] _sizes = new long[13];
    private readonly Batch _batch;
    private const int Capacity = 32;

    public MetalKernel(FdtdLayout layout)
    {
        Layout = layout;
        if (WaveExecution.FieldBytes(layout.Grid) > Gpu.Budget || 8L * layout.Length > Gpu.MaxBuffer)
            throw new MetalException("FDTD fields exceed the Metal device memory budget.");
        _handle = Create();
        try
        {
            for (int i = 0; i < 4; i++) Buffer<float>(i, layout.Length);
            var coefficients = Buffer<(float Keep, float Flow)>(4, layout.Length);
            layout.FillCoefficients(coefficients);
            // Bits 0..2 mark open positive faces. Bit 3 marks air, bit 4 selects wall coefficients.
            // Never connect the last Z column to the first column of the next X plane.
            var mask = Buffer<byte>(12, layout.Length);
            for (int x = 0; x < layout.Grid.Nx; x++)
                for (int z = 0; z < layout.Grid.Nz; z++)
                {
                    int start = layout.Index(x, 0, z);
                    for (int i = start; i < start + layout.Grid.Ny; i++)
                    {
                        if (coefficients[i].Flow == 0) continue;
                        byte flags = 8;
                        if (coefficients[i + layout.StrideX].Flow != 0) flags |= 1;
                        if (coefficients[i + 1].Flow != 0) flags |= 2;
                        if (z + 1 < layout.Grid.Nz && coefficients[i + layout.StrideZ].Flow != 0) flags |= 4;
                        if (coefficients[i] != (1f, layout.Lambda)) flags |= 16;
                        mask[i] = flags;
                    }
                }
            _batch = new Batch
            {
                First = layout.First, Sx = layout.StrideX, Sz = layout.StrideZ,
                Count = layout.StrideX * layout.Grid.Nx, Lambda = layout.Lambda,
                Nz = layout.Grid.Nz, Every = 1
            };
        }
        catch { Dispose(); throw; }
    }

    public void Dispose()
    {
        if (_handle != 0) Free(_handle);
        _handle = 0;
    }

    private Span<T> Buffer<T>(int index, int count) where T : unmanaged
    {
        ObjectDisposedException.ThrowIf(_handle == 0, this);
        long size = Math.Max(16, (long)count * sizeof(T));
        if (size != _sizes[index])
        {
            if (size > Gpu.MaxBuffer || _sizes.Sum() - _sizes[index] + size > Gpu.Budget)
                throw new MetalException("Recording buffers exceed the Metal device memory budget.");
            _buffers[index] = Allocate(_handle, index, (nuint)size);
            if (_buffers[index] == 0) throw new MetalException($"Metal buffer allocation failed ({size} bytes).");
            _sizes[index] = size;
        }
        return new Span<T>((void*)_buffers[index], count);
    }

    internal Span<float> Field(int index)
    {
        ObjectDisposedException.ThrowIf(_handle == 0, this);
        if ((uint)index >= 4) throw new ArgumentOutOfRangeException(nameof(index));
        return new Span<float>((void*)_buffers[index], Layout.Length);
    }

    // Used by the benchmark and physics tests with initial conditions set directly in the fields.
    internal void Advance(int steps, CancellationToken ct)
    {
        for (int i = 5; i < 12; i++) Buffer<float>(i, i == 5 ? 64 : 4);
        int* frames = stackalloc int[Capacity];
        new Span<int>(frames, Capacity).Clear();
        while (steps > 0)
        {
            ct.ThrowIfCancellationRequested();
            int count = Math.Min(steps, Capacity);
            if (Run(_handle, _batch, count, frames, -1) == 0) throw Failure();
            steps -= count;
        }
    }

    public void Simulate(WaveRecording r, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        // New Metal buffers are zeroed. Subsequent sources start from silence too.
        if (_buffers[5] != 0)
            for (int i = 0; i < 4; i++) Field(i).Clear();
        var b = _batch;
        b.Receivers = r.Receivers.Length;
        b.Cells = r.Cells.Length;
        b.Every = r.Every;
        b.Pixels = r.Slice.Pixels;
        b.Width = r.Slice.Width;
        b.Factor = r.Slice.Factor;
        var points = Buffer<(int, float)>(5, 32 + 8 * b.Receivers);
        points.Clear();
        r.Source.WriteStencils(points);
        for (int i = 0; i < b.Receivers; i++) r.Receivers[i].CopyTo(points[(32 + i * 8)..]);
        var pulse = Buffer<(float, float, float, float)>(6, r.Steps);
        for (int n = 0; n < r.Steps; n++)
            pulse[n] = (r.Source.Pressure(n), r.Source.Velocity(n, 0), r.Source.Velocity(n, 1), r.Source.Velocity(n, 2));
        r.Cells.CopyTo(Buffer<int>(7, b.Cells));
        // Pad narrow grids so a whole averaging block can always be read.
        b.Nz = Math.Max(b.Nz, b.Factor);
        var indices = Buffer<int>(8, checked(Math.Max(Layout.Grid.Nx, b.Factor) * b.Nz));
        for (int i = 0; i < indices.Length; i++)
            indices[i] = r.Slice.SampleIndex(Layout, i / b.Nz, i % b.Nz);
        var receivers = Buffer<float>(9, checked(Capacity * b.Receivers));
        Buffer<float>(10, checked(Capacity * b.Cells));
        var slices = Buffer<float>(11, checked(Capacity * b.Pixels));
        int* frames = stackalloc int[Capacity];
        int batchSize = Capacity;
        for (int start = 0; start < r.Steps;)
        {
            ct.ThrowIfCancellationRequested();
            int count = Math.Min(batchSize, r.Steps - start), images = 0;
            b.Step = start;
            for (int j = 0; j < count; j++)
            {
                var (from, to) = r.Slice.Frames(start + j);
                frames[j] = from < to ? ++images : 0;
            }
            long begin = Stopwatch.GetTimestamp();
            if (Run(_handle, b, count, frames, r.Source.Directional ? 1 : 0) == 0) throw Failure();
            double elapsed = Stopwatch.GetElapsedTime(begin).TotalMilliseconds;
            if (elapsed > 150) batchSize = Math.Max(1, batchSize / 2);
            else if (elapsed < 50) batchSize = Math.Min(Capacity, batchSize * 2);
            ct.ThrowIfCancellationRequested();
            for (int j = 0; j < count; j++)
            {
                int n = start + j;
                for (int k = 0; k < b.Receivers; k++) r.Samples[k][n] = receivers[j * b.Receivers + k];
                if ((n + 1) % b.Every == 0)
                    r.Bands(n, k => ((float*)_buffers[10])[j * b.Cells + k]);
                if (frames[j] != 0)
                {
                    var (from, to) = r.Slice.Frames(n);
                    for (int f = from; f < to; f++)
                        for (int k = 0; k < b.Pixels; k++)
                            r.Slice.Add(f, k, slices[(frames[j] - 1) * b.Pixels + k], r.Amplitude);
                }
                r.Progress(n);
            }
            start += count;
        }
    }
}
