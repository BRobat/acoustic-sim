using System.Text.Json.Serialization;

namespace Acoustics.Domain.Geometry;

/// <summary>
/// A line in the floor plan through two points, (Ax, Az) → (Bx, Bz). Used to slice a floor or ceiling panel in two
/// (<see cref="PanelNode.Cut"/>) and as the hinge a tilted panel turns around (<see cref="Plane.Hinge"/>).
/// "Left" of the line is where <see cref="PolygonMath.Cross"/> is positive, the same side the air is on for walls.
/// </summary>
public sealed record CutLine(double Ax, double Az, double Bx, double Bz)
{
    public double Length() => Math.Sqrt((Bx - Ax) * (Bx - Ax) + (Bz - Az) * (Bz - Az));

    /// <summary>Signed distance from (x, z) to the line, positive on the left. NaN for a degenerate line.</summary>
    public double SignedDistance(double x, double z)
    {
        double dx = Bx - Ax, dz = Bz - Az;
        return (dx * (z - Az) - dz * (x - Ax)) / Math.Sqrt(dx * dx + dz * dz);
    }

    /// <summary>Unscaled side test: &gt; 0 left, &lt; 0 right, 0 on the line.</summary>
    public double Side(double x, double z) => (Bx - Ax) * (z - Az) - (Bz - Az) * (x - Ax);
}

/// <summary>
/// The plane of a floor or ceiling panel. Without a hinge (or with a zero tilt) it is the flat plane y = <see cref="Y"/>.
/// With a hinge, the plane contains the hinge line at height <see cref="Y"/> and rises by tan(<see cref="TiltDeg"/>)
/// per metre towards the hinge's left side (a negative tilt falls).
/// </summary>
public sealed record Plane(
    double Y,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] CutLine? Hinge = null,
    double TiltDeg = 0)
{
    /// <summary>The plane's height at (x, z).</summary>
    public double At(double x, double z) => Y + Slope() * (Hinge?.SignedDistance(x, z) ?? 0);

    /// <summary>tan(tilt), or 0 for a flat plane.</summary>
    public double Slope() => Hinge is null || TiltDeg == 0 ? 0 : Math.Tan(TiltDeg * Math.PI / 180);

    /// <summary>∂y/∂x and ∂y/∂z.</summary>
    public (double Gx, double Gz) Gradient()
    {
        double s = Slope();
        if (s == 0 || Hinge is null) return (0, 0);
        double len = Hinge.Length();
        return (-s * (Hinge.Bz - Hinge.Az) / len, s * (Hinge.Bx - Hinge.Ax) / len);
    }

    public bool IsTilted() => Slope() != 0;
}

/// <summary>
/// A node of a floor or ceiling panel tree (schema v3). Either a <b>leaf</b> (a panel: id, material, optional plane)
/// or a <b>split</b> (id, cut line, left and right children: <see cref="Left"/> is the part left of the cut).
/// A panel's region is the room's floor plan clipped by the half-planes on its path from the root, so the panels
/// always tile the room exactly, whatever the walls do.
/// <para>
/// A plain v1/v2 surface (<c>{"id","materialId"}</c>) is a leaf without a plane: the floor at y = 0, the ceiling at
/// <see cref="RoomGeometry.Height"/>.
/// </para>
/// </summary>
public sealed record PanelNode(
    string Id,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? MaterialId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Plane? Plane = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] CutLine? Cut = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PanelNode? Left = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] PanelNode? Right = null)
{
    /// <summary>A split node (has a cut). Methods, not properties, so they are not serialized.</summary>
    public bool IsSplit() => Cut is not null;

    /// <summary>The panels (leaves), left before right.</summary>
    public IEnumerable<PanelNode> Leaves()
    {
        if (!IsSplit()) { yield return this; yield break; }
        if (Left is not null) foreach (var l in Left.Leaves()) yield return l;
        if (Right is not null) foreach (var r in Right.Leaves()) yield return r;
    }

    /// <summary>Every node, parents before children.</summary>
    public IEnumerable<PanelNode> Nodes()
    {
        yield return this;
        if (Left is not null) foreach (var n in Left.Nodes()) yield return n;
        if (Right is not null) foreach (var n in Right.Nodes()) yield return n;
    }

    /// <summary>The leaf that holds (x, z). Points on a cut line go left.</summary>
    public PanelNode LeafAt(double x, double z)
    {
        var node = this;
        while (node.IsSplit() && node.Left is not null && node.Right is not null)
            node = node.Cut!.Side(x, z) >= 0 ? node.Left : node.Right;
        return node;
    }

    /// <summary>True when the tree is more than one flat panel at the default height.</summary>
    public bool NeedsSchemaV3() => IsSplit() || Plane is not null;

    /// <summary>A plain surface is a leaf without a plane, so v1/v2 code that builds <see cref="SurfaceRef"/>s still works.</summary>
    public static implicit operator PanelNode(SurfaceRef s) => new(s.Id, s.MaterialId);
}
