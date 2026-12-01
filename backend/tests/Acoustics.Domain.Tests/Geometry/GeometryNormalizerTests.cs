using Acoustics.Domain.Geometry;
using Acoustics.Domain.Validation;

namespace Acoustics.Domain.Tests.Geometry;

public sealed class GeometryNormalizerTests
{
    [Fact]
    public void Counter_clockwise_geometry_is_returned_unchanged()
    {
        var g = TestRooms.LShape();
        Assert.Same(g, GeometryNormalizer.EnsureCounterClockwise(g));
    }

    [Fact]
    public void Clockwise_loop_is_reversed_and_each_wall_keeps_its_edge()
    {
        // Clockwise: w-1 (0,0)→(0,4), w-2 (0,4)→(6,4), w-3 (6,4)→(6,0), w-4 (6,0)→(0,0)
        var clockwise = TestRooms.FromPoints([(0, 0), (0, 4), (6, 4), (6, 0)]);

        var fixedGeometry = GeometryNormalizer.EnsureCounterClockwise(clockwise);

        Assert.True(PolygonMath.SignedArea(fixedGeometry.Vertices) > 0);
        Assert.Empty(new RoomValidator(new()).Validate(fixedGeometry, TestRooms.Materials));

        // Every wall id still sits between the same two points (direction reversed).
        var before = Edges(clockwise);
        var after = Edges(fixedGeometry);
        foreach (var (id, (a, b)) in before)
            Assert.Equal((b, a), after[id]);
    }

    private static Dictionary<string, ((double, double), (double, double))> Edges(RoomGeometry g) =>
        g.Walls.Select((w, i) =>
        {
            var a = g.Vertices[i];
            var b = g.Vertices[(i + 1) % g.Vertices.Count];
            return (w.Id, ((a.X, a.Z), (b.X, b.Z)));
        }).ToDictionary(x => x.Id, x => x.Item2);
}
