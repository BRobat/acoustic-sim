using Acoustics.Domain.Geometry;
using Acoustics.Domain.Validation;

namespace Acoustics.Domain.Tests.Geometry;

public sealed class WindowTests
{
    private static readonly WallWindow Glass = new("pane", "mat-glass", 2, 1.5, 0, .8, 2);

    private static RoomGeometry Room(params WallWindow[] windows)
    {
        var g = TestRooms.Rectangle();
        return g with { SchemaVersion = 5, Walls = [g.Walls[0] with { Windows = windows }, .. g.Walls.Skip(1)] };
    }

    [Fact]
    public void Glazing_replaces_wall_area_and_material_without_opening_the_room()
    {
        var g = Room(Glass);
        Assert.Empty(new RoomValidator(new()).Validate(g, TestRooms.Materials));
        var model = RoomModel.Build(g, TestRooms.Materials);
        var plain = RoomModel.Build(TestRooms.Rectangle(), TestRooms.Materials);
        Assert.Equal(plain.Volume, model.Volume);
        Assert.Equal(plain.TotalSurfaceArea, model.TotalSurfaceArea);
        var wall = model.Surfaces[0];
        var pane = model.Surfaces.Single(s => s.Id == Glass.Id);
        Assert.Equal(15, wall.Area);
        Assert.Equal(3, pane.Area);
        Assert.Equal(plain.AbsorptionArea[0] + 3 * (.35 - plain.Surfaces[0].Absorption[0]), model.AbsorptionArea[0], 8);
        var point = new Vec3(3, 1, 0);
        Assert.False(Polygon3.Contains(wall.Polygon, wall.Holes, wall.Normal, point, 1e-6));
        Assert.True(Polygon3.Contains(pane.Polygon, pane.Holes, pane.Normal, point, 1e-6));
    }

    [Fact]
    public void Windows_require_a_supported_schema_and_valid_space()
    {
        var validator = new RoomValidator(new());
        foreach (var g in new[] { Room(Glass with { Offset = 2 }), Room(Glass with { Sill = 1.5 }),
            Room(Glass, Glass with { Id = "other" }), Room(Glass with { Panes = 0 }) })
            Assert.Contains(validator.Validate(g, TestRooms.Materials), e => e.Code == ErrorCodes.InvalidWindow);
        Assert.Contains(validator.Validate(Room(Glass) with { SchemaVersion = 4 }, TestRooms.Materials),
            e => e.Code == ErrorCodes.UnsupportedSchemaVersion);
    }
}
