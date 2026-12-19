namespace Acoustics.Domain.Geometry;

// The geometry document stored in RoomVersion.Geometry (spec §3.2).
// Property names map 1:1 to the camelCase JSON. Ids are frontend-generated and stable across versions.

/// <summary>
/// A whole room version: floor plan, height, surfaces' materials, sources, receivers, environment.
/// <para>
/// <see cref="Floor"/> and <see cref="Ceiling"/> are panel trees (<see cref="PanelNode"/>): one flat surface each
/// (the floor at y = 0, the ceiling at <see cref="Height"/>) unless they are sliced into panels with their own
/// heights and tilts, which needs schema version 3. <see cref="Height"/> stays the height of every ceiling panel
/// without its own plane.
/// </para>
/// <para>
/// The floor plan is the outer loop (<see cref="Vertices"/>/<see cref="Walls"/>, counter-clockwise) plus any number of
/// <see cref="Holes"/> (columns: clockwise loops inside it). Holes need schema version 2; a v1 document has none.
/// </para>
/// <para><see cref="Furniture"/> are solid boxes standing on the floor; they need schema version 4.</para>
/// </summary>
public sealed record RoomGeometry(
    int SchemaVersion,
    double Height,
    double SnapStep,
    IReadOnlyList<Vertex> Vertices,
    IReadOnlyList<SurfaceRef> Walls,
    PanelNode Floor,
    PanelNode Ceiling,
    IReadOnlyList<Panel> Panels,
    IReadOnlyList<SoundSource> Sources,
    IReadOnlyList<Receiver> Receivers,
    EnvironmentSettings Environment,
    HeatmapSettings Heatmap,
    IReadOnlyList<WallLoop>? Holes = null,
    IReadOnlyList<Furniture>? Furniture = null)
{
    /// <summary>
    /// The newest schema version. Version 1 (no holes), 2 (holes, flat floor and ceiling) and 3 (floor and ceiling
    /// panels, no furniture) are still accepted.
    /// </summary>
    public const int CurrentSchemaVersion = 5;
    public const int MinSchemaVersion = 1;

    /// <summary>The columns. A missing <c>holes</c> key (every v1 document) reads as an empty list.</summary>
    public IReadOnlyList<WallLoop> Holes { get; init; } = Holes ?? [];

    /// <summary>The boxes standing in the room (schema version 4). A missing <c>furniture</c> key reads as an empty list.</summary>
    public IReadOnlyList<Furniture> Furniture { get; init; } = Furniture ?? [];

    public IEnumerable<WallWindow> Windows() => Walls.SelectMany(w => w.Windows ?? []);

    /// <summary>The outer loop as a <see cref="WallLoop"/>. A method, not a property, so it is not serialized.</summary>
    public WallLoop Outline() => new(Vertices, Walls);

    /// <summary>The outer loop first, then every hole in order.</summary>
    public IEnumerable<WallLoop> Loops() => Holes.Prepend(Outline());

    /// <summary>True when the floor or ceiling is sliced or has its own plane (schema version 3).</summary>
    public bool HasPanels() => Floor.NeedsSchemaV3() || Ceiling.NeedsSchemaV3();

    /// <summary>Every floor and ceiling panel (leaf), floor first.</summary>
    public IEnumerable<PanelNode> FloorAndCeilingPanels() => Floor.Leaves().Concat(Ceiling.Leaves());
}

/// <summary>
/// A closed loop of walls: <c>Walls[i]</c> goes from <c>Vertices[i]</c> to <c>Vertices[(i + 1) % n]</c>.
/// Used for holes; the outer loop is stored flat on <see cref="RoomGeometry"/> for v1 compatibility.
/// </summary>
public sealed record WallLoop(IReadOnlyList<Vertex> Vertices, IReadOnlyList<SurfaceRef> Walls)
{
    /// <summary>The walls with their end points.</summary>
    public IEnumerable<(Vertex A, Vertex B, SurfaceRef Wall)> Segments() =>
        Walls.Select((w, i) => (Vertices[i], Vertices[(i + 1) % Vertices.Count], w));
}

/// <summary>A floor-plan corner in the XZ plane.</summary>
public sealed record Vertex(string Id, double X, double Z);

/// <summary>A wall (or a plain floor or ceiling, which converts to a <see cref="PanelNode"/>): its id and the one material it uses.</summary>
public sealed record SurfaceRef(string Id, string MaterialId,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<WallWindow>? Windows = null);

/// <summary>Offset from the wall midpoint along its direction, sill above the highest floor beneath the span.</summary>
public sealed record WallWindow(string Id, string MaterialId, double Width, double Height, double Offset, double Sill, int Panes);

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
