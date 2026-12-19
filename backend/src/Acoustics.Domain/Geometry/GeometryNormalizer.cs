namespace Acoustics.Domain.Geometry;

/// <summary>Fixes that the backend may apply automatically before validation (rule G6).</summary>
public static class GeometryNormalizer
{
    /// <summary>
    /// Makes the outer loop counter-clockwise and every hole clockwise (signed area &gt; 0 and &lt; 0, spec §3.2).
    /// A loop with the wrong orientation is reversed so that every wall keeps its id, its material and the same
    /// physical edge. Returns the input unchanged when nothing needs fixing.
    /// </summary>
    public static RoomGeometry NormalizeOrientation(RoomGeometry g)
    {
        var outline = Orient(g.Outline(), counterClockwise: true);
        var holes = g.Holes.Select(h => Orient(h, counterClockwise: false)).ToList();

        bool outlineChanged = !ReferenceEquals(outline.Vertices, g.Vertices);
        bool holesChanged = holes.Where((h, i) => !ReferenceEquals(h, g.Holes[i])).Any();
        if (!outlineChanged && !holesChanged) return g;
        return g with { Vertices = outline.Vertices, Walls = outline.Walls, Holes = holesChanged ? holes : g.Holes };
    }

    private static WallLoop Orient(WallLoop loop, bool counterClockwise)
    {
        int n = loop.Vertices.Count;
        if (n < 3 || loop.Walls.Count != n) return loop; // G1 reports it
        double area = PolygonMath.SignedArea(loop.Vertices);
        if (counterClockwise ? area >= 0 : area <= 0) return loop;

        // New vertex k = old vertex (n-1-k). New wall k joins new vertices k and k+1,
        // i.e. old vertices (n-1-k) and (n-2-k), which is old wall (n-2-k) mod n.
        var vertices = new Vertex[n];
        var walls = new SurfaceRef[n];
        for (int k = 0; k < n; k++)
        {
            vertices[k] = loop.Vertices[n - 1 - k];
            var wall = loop.Walls[((n - 2 - k) % n + n) % n];
            walls[k] = wall.Windows is null ? wall : wall with
            {
                Windows = wall.Windows.Select(w => w with { Offset = -w.Offset }).ToArray()
            };
        }
        return new WallLoop(vertices, walls);
    }
}
