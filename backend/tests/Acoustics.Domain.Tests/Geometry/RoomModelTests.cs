using Acoustics.Domain;
using Acoustics.Domain.Geometry;

namespace Acoustics.Domain.Tests.Geometry;

public sealed class RoomModelTests
{
    [Fact]
    public void Rectangle_has_expected_volume_areas_and_surface_count()
    {
        var room = RoomModel.Build(TestRooms.Rectangle(), TestRooms.Materials);

        Assert.Equal(6, room.Surfaces.Count); // 4 walls + floor + ceiling
        Assert.Equal(24, room.FloorArea, 9);
        Assert.Equal(72, room.Volume, 9);
        Assert.Equal(2 * 24 + (6 + 4 + 6 + 4) * 3, room.TotalSurfaceArea, 9);
    }

    [Fact]
    public void L_shape_volume_is_floor_area_times_height()
    {
        var room = RoomModel.Build(TestRooms.LShape(), TestRooms.Materials);
        Assert.Equal(27 * 3, room.Volume, 9); // 36 − 9 = 27 m²
    }

    [Fact]
    public void Wall_normals_point_into_the_room()
    {
        var g = TestRooms.LShape();
        var room = RoomModel.Build(g, TestRooms.Materials);

        // For every wall, a point a little way along the normal from its midpoint must be inside the floor plan.
        foreach (var wall in room.Surfaces.Where(s => s.Kind == SurfaceKind.Wall))
        {
            var mid = (wall.Polygon[0] + wall.Polygon[1]) * 0.5;
            var probe = mid + wall.Normal * 0.05;
            Assert.True(PolygonMath.Contains(g.Vertices, probe.X, probe.Z), $"{wall.Id} normal points outwards");
            Assert.Equal(1, wall.Normal.Length(), 9);
        }

        Assert.Equal(new Vec3(0, 1, 0), room.Surfaces.Single(s => s.Kind == SurfaceKind.Floor).Normal);
        Assert.Equal(new Vec3(0, -1, 0), room.Surfaces.Single(s => s.Kind == SurfaceKind.Ceiling).Normal);
    }

    [Fact]
    public void Angled_wall_has_true_area_and_an_inward_normal()
    {
        // w-2 runs from (6,0) to (3,4): 5 m long, at an angle.
        var g = TestRooms.FromPoints([(0, 0), (6, 0), (3, 4), (0, 4)]);
        var room = RoomModel.Build(g, TestRooms.Materials);
        var wall = room.Surfaces.Single(s => s.Id == "w-2");

        Assert.Equal(5 * 3, wall.Area, 9);
        // (−dz, 0, dx) / length with (dx, dz) = (−3, 4): (−0.8, 0, −0.6), towards the room's middle.
        Assert.Equal(-0.8, wall.Normal.X, 9);
        Assert.Equal(-0.6, wall.Normal.Z, 9);
        Assert.Equal((6 + 3) / 2.0 * 4 * 3, room.Volume, 9);
    }

    [Fact]
    public void Column_walls_are_surfaces_and_the_floor_excludes_the_column()
    {
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(3, 1, 1));
        var room = RoomModel.Build(g, TestRooms.Materials);

        Assert.Equal(10, room.Surfaces.Count); // 4 outer walls + 4 column walls + floor + ceiling
        Assert.Equal(23, room.FloorArea, 9);
        Assert.Equal(69, room.Volume, 9);
        Assert.Equal(2 * 23 + (20 + 4) * 3, room.TotalSurfaceArea, 9);

        // Column walls face the air: a point a little way along the normal is on the floor, outside the column.
        foreach (var wall in room.Surfaces.Where(s => s.Id.StartsWith("c1-w-")))
        {
            var probe = (wall.Polygon[0] + wall.Polygon[1]) * 0.5 + wall.Normal * 0.05;
            Assert.True(g.IsInside(probe.X, probe.Z), $"{wall.Id} normal points into the column");
            Assert.Equal(3, wall.Area, 9);
        }

        var floor = room.Surfaces.Single(s => s.Kind == SurfaceKind.Floor);
        Assert.Equal(4, Assert.Single(floor.Holes).Count);
        Assert.Equal(23, floor.Area, 9);
    }

    [Fact]
    public void Spec_example_first_wall_normal_is_plus_z()
    {
        var room = RoomModel.Build(TestRooms.Rectangle(), TestRooms.Materials);
        Assert.Equal(new Vec3(0, 0, 1), room.Surfaces.Single(s => s.Id == "w-1").Normal);
    }

    [Fact]
    public void Mean_absorption_is_area_weighted()
    {
        var room = RoomModel.Build(TestRooms.Rectangle(), TestRooms.Materials);

        // 125 Hz: walls 60 m² × 0.01, carpet floor 24 m² × 0.08, tile ceiling 24 m² × 0.50
        double expected = (60 * 0.01 + 24 * 0.08 + 24 * 0.50) / 108;
        Assert.Equal(expected, room.MeanAbsorption[0], 12);
        Assert.Equal(expected * 108, room.AbsorptionArea[0], 12);
    }
}
