using System.Text.Json.Serialization;
using Acoustics.Domain.Simulation;

namespace Acoustics.Domain.Results;

/// <summary>
/// Result metadata of one job (spec §8.1): small JSON that describes the metrics and the binary blobs.
/// Stored as jsonb in <c>simulation_results.metadata</c> and returned as-is by <c>GET …/result</c>.
/// <para>
/// <see cref="ApproximateGeometry"/>: true when the wave grid had to approximate an angled wall with a staircase.
/// Metadata stored before this field existed has no such key and reads as false.
/// </para>
/// </summary>
public sealed record ResultMetadata(
    Guid JobId,
    SimulationMethod Method,
    bool ApproximateGeometry,
    IReadOnlyList<double> BandsHz,
    IReadOnlyList<bool> ValidBands,
    double ValidUpToHz,
    double EchogramBinMs,
    double IrLengthS,
    SimulationSettings Settings,
    RoomMetrics Room,
    IReadOnlyList<ReceiverResult> Receivers,
    GridResult Grid,
    AnimationResult Animation,
    IReadOnlyList<BlobInfo> Blobs);

public sealed record RoomMetrics(
    double Volume,
    double SurfaceArea,
    IReadOnlyList<double> MeanAbsorption,
    IReadOnlyList<double> SabineT,
    IReadOnlyList<double> EyringT,
    double SchroederHz);

/// <summary>Metrics at one receiver. Band values are null for bands that are not valid for the method.</summary>
public sealed record ReceiverResult(
    string Id,
    BandMetrics Bands,
    double? SplTotal,
    double? Sti,
    ReceiverBlobs Blobs,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] double? IrSampleRate = null);

public sealed record BandMetrics(
    IReadOnlyList<double?> T30,
    IReadOnlyList<double?> Edt,
    IReadOnlyList<double?> C80,
    IReadOnlyList<double?> D50,
    IReadOnlyList<double?> Spl);

public sealed record ReceiverBlobs(
    string Echogram,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Ir = null);

public sealed record GridResult(
    double HeightM,
    double SpacingM,
    double OriginX,
    double OriginZ,
    int Nx,
    int Nz,
    string MaskBlob,
    GridMetricBlobs MetricBlobs,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? StiBlob = null);

public sealed record GridMetricBlobs(string Spl, string T30, string Edt, string C80, string D50);

/// <summary>
/// The animation is one of two shapes, told apart by <c>"kind"</c> in the JSON (like a TypeScript discriminated union).
/// </summary>
[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(WaveSliceAnimation), "WaveSlice")]
[JsonDerivedType(typeof(RayPathsAnimation), "RayPaths")]
public abstract record AnimationResult(string Blob);

/// <summary>Blob: int16 [frames, nz, nx]; pressure in Pa = value · scale[frame] (scale blob: float32 [frames]).</summary>
public sealed record WaveSliceAnimation(
    string Blob,
    double FrameIntervalMs,
    int Frames,
    int Nx,
    int Nz,
    string Dtype,
    string ScaleBlob,
    double OriginX,
    double OriginZ,
    double SpacingM,
    double HeightM) : AnimationResult(Blob);

/// <summary>Blob: float32 [paths, maxPoints, 4] = x, y, z, t; unused points are NaN.</summary>
public sealed record RayPathsAnimation(
    string Blob,
    int Paths,
    int MaxPoints,
    string Dtype,
    string Layout) : AnimationResult(Blob);

public sealed record BlobInfo(string Name, string Dtype, IReadOnlyList<int> Shape, long Bytes);
