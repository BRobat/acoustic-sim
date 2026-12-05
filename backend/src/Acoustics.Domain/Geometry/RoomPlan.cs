namespace Acoustics.Domain.Geometry;

/// <summary>
/// Floor-plan questions about a whole room: the outer loop minus its holes (columns). Use these instead of working
/// on <see cref="RoomGeometry.Vertices"/> alone, which ignores the columns.
/// </summary>
public static class RoomPlan
{
    /// <summary>Every wall of every loop with its end points: outer loop first, then the holes.</summary>
    public static IEnumerable<(Vertex A, Vertex B, SurfaceRef Wall)> WallSegments(this RoomGeometry g) =>
        g.Loops().SelectMany(l => l.Segments());

    /// <summary>
    /// Is (x, z) on the floor: inside the outer loop and outside every hole? Points exactly on a wall may go either
    /// way; callers that care also check <see cref="DistanceToWalls"/>.
    /// </summary>
    public static bool IsInside(this RoomGeometry g, double x, double z) =>
        PolygonMath.Contains(g.Vertices, x, z) && !g.Holes.Any(h => PolygonMath.Contains(h.Vertices, x, z));

    /// <summary>Distance in plan from (x, z) to the nearest wall of any loop.</summary>
    public static double DistanceToWalls(this RoomGeometry g, double x, double z)
    {
        double nearest = double.PositiveInfinity;
        foreach (var (a, b, _) in g.WallSegments())
            nearest = Math.Min(nearest, PolygonMath.DistanceToSegment(a, b, x, z));
        return nearest;
    }

    /// <summary>Floor area in m²: the outer loop's area minus the holes' areas.</summary>
    public static double FloorArea(this RoomGeometry g) =>
        Math.Abs(PolygonMath.SignedArea(g.Vertices)) - g.Holes.Sum(h => Math.Abs(PolygonMath.SignedArea(h.Vertices)));

    /// <summary>True when any wall of any loop is not axis-aligned (FDTD then staircases it: <c>approximateGeometry</c>).</summary>
    public static bool HasAngledWalls(this RoomGeometry g) => g.Loops().Any(l => PolygonMath.HasAngledWalls(l.Vertices));
}
