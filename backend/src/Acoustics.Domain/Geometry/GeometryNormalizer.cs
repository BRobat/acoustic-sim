namespace Acoustics.Domain.Geometry;

/// <summary>Fixes that the backend may apply automatically before validation (rule G6).</summary>
public static class GeometryNormalizer
{
    /// <summary>
    /// If the loop is clockwise (signed area &lt; 0), reverses the vertices and re-orders the walls so every
    /// wall keeps its id, its material and the same physical edge. Otherwise returns the input unchanged.
    /// </summary>
    public static RoomGeometry EnsureCounterClockwise(RoomGeometry g)
    {
        int n = g.Vertices.Count;
        if (n < 3 || g.Walls.Count != n || PolygonMath.SignedArea(g.Vertices) >= 0)
            return g;

        // New vertex k = old vertex (n-1-k). New wall k joins new vertices k and k+1,
        // i.e. old vertices (n-1-k) and (n-2-k), which is old wall (n-2-k) mod n.
        var vertices = new Vertex[n];
        var walls = new SurfaceRef[n];
        for (int k = 0; k < n; k++)
        {
            vertices[k] = g.Vertices[n - 1 - k];
            walls[k] = g.Walls[((n - 2 - k) % n + n) % n];
        }
        return g with { Vertices = vertices, Walls = walls };
    }
}
