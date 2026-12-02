using System.Runtime.InteropServices;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Results;
using Acoustics.Domain.Simulation;

namespace Acoustics.Solvers;

/// <summary>Everything a solver needs. Built by the worker from a room version and the run's settings.</summary>
public sealed record SimulationInput(RoomGeometry Geometry, RoomModel Room, SimulationSettings Settings);

/// <summary>A progress report: fraction done in [0, 1] and a short label for the UI.</summary>
public readonly record struct SolverProgress(double Fraction, string Stage);

/// <summary>
/// One solver (spec §2.2). Pure computation: no DB, no HTTP, no files.
/// <para>
/// <c>Run</c> is deliberately <b>synchronous</b>: it is CPU-bound and the worker runs it on a dedicated thread
/// (<c>TaskCreationOptions.LongRunning</c>). An async method would gain nothing here.
/// It must call <c>ct.ThrowIfCancellationRequested()</c> regularly.
/// </para>
/// </summary>
public interface ISolver
{
    SimulationMethod Method { get; }

    SimulationOutput Run(SimulationInput input, IProgress<SolverProgress> progress, CancellationToken ct);
}

/// <summary>
/// The solver's result. <see cref="ResultMetadata.JobId"/> is left empty; the worker fills it in.
/// <see cref="ResultMetadata.Blobs"/> already lists every entry of <see cref="Blobs"/>.
/// </summary>
public sealed record SimulationOutput(ResultMetadata Metadata, IReadOnlyList<OutputBlob> Blobs);

/// <summary>A raw little-endian array (spec §8.2). <c>Shape</c> is row-major, last dimension fastest.</summary>
public sealed record OutputBlob(string Name, string Dtype, int[] Shape, byte[] Data)
{
    public BlobInfo Info => new(Name, Dtype, Shape, Data.LongLength);

    public static OutputBlob Float32(string name, float[] data, params int[] shape) => Create(name, "float32", data, shape);
    public static OutputBlob Int16(string name, short[] data, params int[] shape) => Create(name, "int16", data, shape);
    public static OutputBlob UInt8(string name, byte[] data, params int[] shape) => Create(name, "uint8", data, shape);

    private static OutputBlob Create<T>(string name, string dtype, T[] data, int[] shape) where T : struct
    {
        if (!BitConverter.IsLittleEndian) throw new PlatformNotSupportedException("Blobs are little-endian.");
        long expected = shape.Aggregate(1L, (a, b) => a * b);
        if (expected != data.LongLength)
            throw new ArgumentException($"Blob {name}: shape [{string.Join(", ", shape)}] does not match {data.Length} values.");
        // Reinterpret the T[] as bytes without converting element by element (like new Uint8Array(float32Array.buffer)).
        return new OutputBlob(name, dtype, shape, MemoryMarshal.AsBytes(data.AsSpan()).ToArray());
    }
}
