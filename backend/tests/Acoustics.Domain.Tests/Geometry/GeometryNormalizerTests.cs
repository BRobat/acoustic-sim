using Acoustics.Domain.Geometry;
using Acoustics.Domain.Validation;

namespace Acoustics.Domain.Tests.Geometry;

public sealed class GeometryNormalizerTests
{
    [Fact]
    public void Counter_clockwise_geometry_is_returned_unchanged()
    {
        var g = TestRooms.LShape();
        Assert.Same(g, GeometryNormalizer.NormalizeOrientation(g));
    }

    [Fact]
    public void Clockwise_loop_is_reversed_and_each_wall_keeps_its_edge()
    {
        // Clockwise: w-1 (0,0)→(0,4), w-2 (0,4)→(6,4), w-3 (6,4)→(6,0), w-4 (6,0)→(0,0)
        var clockwise = TestRooms.FromPoints([(0, 0), (0, 4), (6, 4), (6, 0)]);

        var fixedGeometry = GeometryNormalizer.NormalizeOrientation(clockwise);

        Assert.True(PolygonMath.SignedArea(fixedGeometry.Vertices) > 0);
        Assert.Empty(new RoomValidator(new()).Validate(fixedGeometry, TestRooms.Materials));

        // Every wall id still sits between the same two points (direction reversed).
        var before = Edges(clockwise);
        var after = Edges(fixedGeometry);
        foreach (var (id, (a, b)) in before)
            Assert.Equal((b, a), after[id]);
    }

    [Fact]
    public void Reversing_a_wall_keeps_its_window_on_the_same_spot()
    {
        // Clockwise: w-2 runs (0,4) → (6,4); a 1.2 m window 1 m from (0,4) spans x = 1…2.2.
        var clockwise = TestRooms.FromPoints([(0, 0), (0, 4), (6, 4), (6, 0)]);
        var window = new Opening("o-1", Opening.Window, "mat-glass", 1, 0.9, 1.2, 1.5);
        clockwise = clockwise with
        {
            SchemaVersion = 5,
            Walls = [clockwise.Walls[0], clockwise.Walls[1] with { Openings = [window] }, .. clockwise.Walls.Skip(2)],
        };

        var fixedGeometry = GeometryNormalizer.NormalizeOrientation(clockwise);

        // Now w-2 runs (6,4) → (0,4), so the same window is 6 − 1 − 1.2 = 3.8 m from its new start.
        var wall = fixedGeometry.Walls.Single(w => w.Id == "w-2");
        Assert.Equal(3.8, wall.OpeningList().Single().Offset, 9);
        Assert.Empty(new RoomValidator(new()).Validate(fixedGeometry, TestRooms.Materials));
    }

    [Fact]
    public void Counter_clockwise_column_is_reversed_and_the_outer_loop_kept()
    {
        var g = TestRooms.Rectangle().WithColumn([(3, 1), (4, 1), (4, 2), (3, 2)]);

        var fixedGeometry = GeometryNormalizer.NormalizeOrientation(g);

        Assert.Same(g.Vertices, fixedGeometry.Vertices);
        Assert.True(PolygonMath.SignedArea(fixedGeometry.Holes[0].Vertices) < 0);
        Assert.Empty(new RoomValidator(new()).Validate(fixedGeometry, TestRooms.Materials));
        var before = Edges(g.Holes[0]);
        foreach (var (id, (a, b)) in Edges(fixedGeometry.Holes[0]))
            Assert.Equal((b, a), before[id]);
    }

    [Fact]
    public void Clockwise_column_is_returned_unchanged()
    {
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(3, 1, 1));
        Assert.Same(g, GeometryNormalizer.NormalizeOrientation(g));
    }

    private static Dictionary<string, ((double, double), (double, double))> Edges(WallLoop loop) =>
        loop.Segments().ToDictionary(s => s.Wall.Id, s => ((s.A.X, s.A.Z), (s.B.X, s.B.Z)));

    private static Dictionary<string, ((double, double), (double, double))> Edges(RoomGeometry g) =>
        g.Walls.Select((w, i) =>
        {
            var a = g.Vertices[i];
            var b = g.Vertices[(i + 1) % g.Vertices.Count];
            return (w.Id, ((a.X, a.Z), (b.X, b.Z)));
        }).ToDictionary(x => x.Id, x => x.Item2);
}
