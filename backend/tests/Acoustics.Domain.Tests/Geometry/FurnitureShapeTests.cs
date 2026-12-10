using Acoustics.Domain.Geometry;
using static Acoustics.Domain.Tests.TestRooms;

namespace Acoustics.Domain.Tests.Geometry;

/// <summary>Furniture boxes as room surfaces: faces, normals, volume and the air test (6 × 4 m rooms, 3 m high).</summary>
public sealed class FurnitureShapeTests
{
    [Fact]
    public void A_box_adds_four_outward_sides_and_a_top_after_the_room_surfaces()
    {
        var shape = RoomShape.Build(Rectangle().WithFurniture(Box("b", 4, 2, w: 1, d: 0.6, h: 0.75)));

        Assert.Equal(["w-1", "w-2", "w-3", "w-4", "floor", "ceiling", "b:s0", "b:s1", "b:s2", "b:s3", "b:top"],
            shape.Surfaces.Select(s => s.Id));
        var box = shape.Surfaces.Where(s => s.Kind == SurfaceKind.Furniture).ToDictionary(s => s.Id);

        // Every side faces away from the box centre; the top faces up.
        foreach (var side in box.Values.Where(s => s.Id != "b:top"))
        {
            var mid = side.Polygon.Aggregate(Vec3.Zero, (a, p) => a + p) * (1.0 / side.Polygon.Count);
            Assert.True((mid - new Vec3(4, mid.Y, 2)).Dot(side.Normal) > 0, side.Id);
            Assert.Equal(0.75, side.Polygon.Max(p => p.Y), 9);
            Assert.Equal(0, side.Polygon.Min(p => p.Y), 9);
        }
        Assert.Equal(new Vec3(0, 1, 0), box["b:top"].Normal);
        Assert.Equal(0.6, box["b:top"].Area, 9);
        Assert.Equal(2 * (1 + 0.6) * 0.75, box.Values.Where(s => s.Id != "b:top").Sum(s => s.Area), 9);

        Assert.Equal(72 - 1 * 0.6 * 0.75, shape.Volume, 9);
        Assert.Equal((0.0, 3.0), (shape.MinY, shape.MaxY));
    }

    [Fact]
    public void A_turned_box_keeps_its_size_and_marks_the_room_as_staircased()
    {
        var g = Rectangle().WithFurniture(Box("b", 3, 2, w: 1, d: 0.5, h: 1, yaw: 30));
        var shape = RoomShape.Build(g);
        Assert.Equal(72 - 0.5, shape.Volume, 9);
        Assert.Equal(0.5, shape.Surfaces.Single(s => s.Id == "b:top").Area, 9);
        Assert.True(RoomShape.IsStaircased(g));
        Assert.False(RoomShape.IsStaircased(Rectangle().WithFurniture(Box("b", 3, 2, yaw: 90))));
    }

    [Fact]
    public void A_box_across_a_floor_step_stands_on_the_higher_side_and_reaches_down_to_the_lower()
    {
        var g = Rectangle().WithFloor(Split("fs", AtX(3).A, AtX(3).B, Leaf("fL", "mat-carpet"), Leaf("fR", "mat-carpet", 0.5)))
            .WithFurniture(Box("b", 3, 2, w: 2, d: 1, h: 1));

        Assert.Equal((0.5, 1.5), g.Extent(g.Furniture[0]));
        var shape = RoomShape.Build(g);
        var west = shape.Surfaces.Single(s => s.Id == "b:s0"); // the x = 2 side, over the low half
        Assert.Equal(1 * 1.5, west.Area, 9);
        Assert.Equal(new Vec3(-1, 0, 0), west.Normal);
        // Air lost: 1 m² at 1.5 m (low half) + 1 m² at 1.0 m (raised half).
        Assert.Equal(72 - 12 * 0.5 - 2.5, shape.Volume, 9);
    }

    [Fact]
    public void Points_inside_a_box_are_not_air()
    {
        var g = Rectangle().WithFurniture(Box("b", 4, 2, h: 0.75));
        Assert.False(g.ContainsPoint(new Vec3(4, 0.5, 2)));
        Assert.True(g.ContainsPoint(new Vec3(4, 1, 2)));
        Assert.True(g.ContainsPoint(new Vec3(1, 0.5, 1)));
        Assert.Equal(0.75, g.AirFloorY(4, 2), 9);
        Assert.Equal(0, g.AirFloorY(1, 1), 9);
    }

    [Fact]
    public void Clearance_counts_box_faces()
    {
        var shape = RoomShape.Build(Rectangle().WithFurniture(Box("b", 4, 2, h: 0.75)));
        Assert.Equal(0.25, shape.Clearance(new Vec3(4, 1, 2)), 9);
    }

    [Fact]
    public void Footprints_that_touch_do_not_overlap()
    {
        Assert.False(FurnitureLayout.Overlaps(Box("a", 1, 1, w: 1, d: 1), Box("b", 2, 1, w: 1, d: 1)));
        Assert.True(FurnitureLayout.Overlaps(Box("a", 1, 1, w: 1, d: 1), Box("b", 1.9, 1, w: 1, d: 1)));
        Assert.True(FurnitureLayout.Overlaps(Box("a", 1, 1, w: 1, d: 1), Box("b", 1.6, 1.6, w: 1, d: 1, yaw: 45)));
        Assert.False(FurnitureLayout.Overlaps(Box("a", 1, 1, w: 1, d: 1), Box("b", 2.3, 2.3, w: 1, d: 1, yaw: 45)));
    }
}
