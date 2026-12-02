namespace Acoustics.Domain.Geometry;

// The geometry document stored in RoomVersion.Geometry (spec §3.2).
// Property names map 1:1 to the camelCase JSON. Ids are frontend-generated and stable across versions.

/// <summary>A whole room version: floor plan, height, surfaces' materials, sources, receivers, environment.</summary>
public sealed record RoomGeometry(
    int SchemaVersion,
    double Height,
    double SnapStep,
    IReadOnlyList<Vertex> Vertices,
    IReadOnlyList<SurfaceRef> Walls,
    SurfaceRef Floor,
    SurfaceRef Ceiling,
    IReadOnlyList<Panel> Panels,
    IReadOnlyList<SoundSource> Sources,
    IReadOnlyList<Receiver> Receivers,
    EnvironmentSettings Environment,
    HeatmapSettings Heatmap)
{
    public const int CurrentSchemaVersion = 1;
}

/// <summary>A floor-plan corner in the XZ plane.</summary>
public sealed record Vertex(string Id, double X, double Z);

/// <summary>A wall, the floor or the ceiling: its id and the one material it uses.</summary>
public sealed record SurfaceRef(string Id, string MaterialId);

/// <summary>Reserved for free-standing panels (later). Must be empty in v1 (rule G9).</summary>
public sealed record Panel(string? Id);

public sealed record SoundSource(
    string Id,
    string Name,
    Vec3 Position,
    SourcePattern Pattern,
    double YawDeg,
    double PitchDeg,
    SourceLevel Level);

/// <summary>Overall sound power level Lw (dB re 1 pW) plus a spectrum shape. <c>BandsDb</c> is used only when Spectrum = Custom.</summary>
public sealed record SourceLevel(double OverallDb, SpectrumPreset Spectrum, IReadOnlyList<double>? BandsDb);

public sealed record Receiver(string Id, string Name, Vec3 Position);

/// <summary>Air conditions. <c>BackgroundNoiseDb</c> is Lp per band, dB re 20 µPa.</summary>
public sealed record EnvironmentSettings(double TemperatureC, double HumidityPct, IReadOnlyList<double> BackgroundNoiseDb);

/// <summary>
/// The horizontal grid of heatmap receivers. Only <c>HeightM</c> is used: the grid spacing is a per-run quality
/// setting (preset or <c>overrides.heatmapSpacingM</c>, spec §5.4/§7.5). <c>SpacingM</c> is optional, kept so
/// older documents still load, and ignored by the solvers.
/// </summary>
public sealed record HeatmapSettings(double HeightM, double? SpacingM = null);
