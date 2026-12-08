using System.Text.Json;
using Acoustics.Domain.Geometry;
using static Acoustics.Domain.Tests.TestRooms;

namespace Acoustics.Domain.Tests.Geometry;

/// <summary>Floor and ceiling panels: surfaces, risers, wall profiles, areas and volume (6 × 4 m rooms, 3 m high).</summary>
public sealed class RoomShapeTests
{
    /// <summary>Floor split at x = 3: the left half at 0, the right half raised to 0.5 m.</summary>
    private static RoomGeometry FloorStep() => Rectangle().WithFloor(
        Split("fs", AtX(3).A, AtX(3).B, Leaf("fL", "mat-carpet"), Leaf("fR", "mat-carpet", 0.5)));

    /// <summary>A gable roof: 2.5 m at x = 0 and x = 6, a 4 m ridge at x = 3.</summary>
    private static RoomGeometry Gable()
    {
        double tilt = Math.Atan(1.5 / 3) * 180 / Math.PI;
        return Rectangle().WithCeiling(Split("cs", AtX(3).A, AtX(3).B,
            Tilted("cL", "mat-tile", 2.5, (0, 4), (0, 0), tilt),
            Tilted("cR", "mat-tile", 2.5, (6, 0), (6, 4), tilt)));
    }

    [Fact]
    public void A_flat_room_gives_the_same_six_surfaces_as_before()
    {
        var shape = RoomShape.Build(Rectangle());
        Assert.Equal(["w-1", "w-2", "w-3", "w-4", "floor", "ceiling"], shape.Surfaces.Select(s => s.Id));
        Assert.Equal(72, shape.Volume, 9);
        Assert.Equal((0.0, 3.0), (shape.MinY, shape.MaxY));
        var w1 = shape.Surfaces[0];
        Assert.Equal([new Vec3(0, 0, 0), new Vec3(6, 0, 0), new Vec3(6, 3, 0), new Vec3(0, 3, 0)], w1.Polygon);
    }

    [Fact]
    public void A_floor_step_adds_a_riser_and_shortens_the_walls_above_it()
    {
        var shape = RoomShape.Build(FloorStep());
        var byId = shape.Surfaces.ToDictionary(s => s.Id);

        Assert.Equal(12, byId["fL"].Area, 9);
        Assert.Equal(12, byId["fR"].Area, 9);
        Assert.Equal(0.5, byId["fR"].Polygon.Max(p => p.Y), 9);

        // The riser belongs to the higher panel and faces the lower one (−x).
        var riser = Assert.Single(shape.Surfaces, s => s.Id.Contains('~'));
        Assert.Equal("fR~fL~1", riser.Id);
        Assert.Equal(SurfaceKind.Floor, riser.Kind);
        Assert.Equal(4 * 0.5, riser.Area, 9);
        Assert.Equal(new Vec3(-1, 0, 0), riser.Normal);

        Assert.Equal(6 * 3 - 3 * 0.5, byId["w-1"].Area, 9); // runs over the step
        Assert.Equal(4 * 2.5, byId["w-2"].Area, 9);          // x = 6, over the raised half
        Assert.Equal(4 * 3, byId["w-4"].Area, 9);            // x = 0, over the low half
        Assert.Equal(72 - 12 * 0.5, shape.Volume, 9);
    }

    [Fact]
    public void A_gable_roof_has_sloped_panels_and_no_riser_at_the_ridge()
    {
        var g = Gable();
        var shape = RoomShape.Build(g);
        var byId = shape.Surfaces.ToDictionary(s => s.Id);

        Assert.DoesNotContain(shape.Surfaces, s => s.Id.Contains('~'));
        Assert.Equal(4.0, g.CeilingY(3, 2), 9);
        Assert.Equal(2.5, g.CeilingY(0, 2), 9);
        Assert.Equal(3.25, g.CeilingY(4.5, 1), 9);

        double slopeFactor = Math.Sqrt(1 + 0.25);
        Assert.Equal(12 * slopeFactor, byId["cL"].Area, 9);
        Assert.Equal(12 * slopeFactor, byId["cR"].Area, 9);
        // The left panel rises towards +x, so its normal leans that way and points down.
        var n = byId["cL"].Normal;
        Assert.Equal(0.5 / slopeFactor, n.X, 9);
        Assert.Equal(-1 / slopeFactor, n.Y, 9);

        Assert.Equal(6 * 2.5 + 6 * 1.5 / 2, byId["w-1"].Area, 9); // a pentagon
        Assert.Equal(5, byId["w-1"].Polygon.Count);
        Assert.Equal(4 * 2.5, byId["w-2"].Area, 9);
        Assert.Equal(24 * 2.5 + 6 * 1.5 / 2 * 4, shape.Volume, 9);
        Assert.Equal(4, shape.MaxY, 9);
    }

    [Fact]
    public void A_cut_through_a_column_gives_risers_on_both_sides_of_it()
    {
        var g = Rectangle().WithColumn(Square(2.5, 1.5, 1)).WithFloor(
            Split("fs", AtX(3).A, AtX(3).B, Leaf("fL", "mat-carpet"), Leaf("fR", "mat-carpet", 0.2)));
        var shape = RoomShape.Build(g);
        var byId = shape.Surfaces.ToDictionary(s => s.Id);

        Assert.Equal(11.5, byId["fL"].Area, 9);
        Assert.Equal(11.5, byId["fR"].Area, 9);
        Assert.Single(byId["fR"].Holes);
        var risers = shape.Surfaces.Where(s => s.Id.Contains('~')).ToList();
        Assert.Equal(2, risers.Count);
        Assert.Equal(3 * 0.2, risers.Sum(r => r.Area), 9);
        Assert.Equal(72 - 3 - 11.5 * 0.2, shape.Volume, 9);
    }

    [Fact]
    public void A_panel_whose_region_is_empty_gives_no_surface()
    {
        var g = Rectangle().WithFloor(Split("fs", (10, 0), (10, 4), Leaf("fL", "mat-carpet"), Leaf("fR", "mat-carpet", 1)));
        var shape = RoomShape.Build(g);
        Assert.Equal(6, shape.Surfaces.Count);
        Assert.Contains(shape.Surfaces, s => s.Id == "fL");
        Assert.Equal(72, shape.Volume, 9);
    }

    [Fact]
    public void Walls_follow_a_tilted_floor()
    {
        // Raked floor: 0 at x = 0 rising to 1 m at x = 6 (hinge along x = 0, pointing −z so +x is on its left).
        double tilt = Math.Atan(1.0 / 6) * 180 / Math.PI;
        var g = Rectangle().WithFloor(Tilted("rake", "mat-carpet", 0, (0, 4), (0, 0), tilt));
        var shape = RoomShape.Build(g);
        var w1 = shape.Surfaces.Single(s => s.Id == "w-1");
        Assert.Equal(6 * 3 - 6 * 1.0 / 2, w1.Area, 9);
        Assert.Equal(72 - 24 * 0.5, shape.Volume, 9);
        Assert.Equal(1, g.FloorY(6, 2), 9);
    }

    [Fact]
    public void Clearance_sees_risers_and_slopes()
    {
        var shape = RoomShape.Build(FloorStep());
        Assert.Equal(0.05, shape.Clearance(new Vec3(2.95, 0.3, 2)), 9); // 5 cm from the riser at x = 3
        Assert.Equal(0.3, shape.Clearance(new Vec3(4, 0.8, 2)), 9);     // 0.3 m above the raised floor
    }

    [Fact]
    public void Panel_trees_round_trip_through_json_and_old_documents_still_load()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var g = Gable();
        string json = JsonSerializer.Serialize(g, options);
        Assert.DoesNotContain("\"cut\":null", json);
        var back = JsonSerializer.Deserialize<RoomGeometry>(json, options)!;
        Assert.Equal(RoomShape.Build(g).Volume, RoomShape.Build(back).Volume, 9);

        string v1 = JsonSerializer.Serialize(Rectangle(), options);
        Assert.Contains("\"floor\":{\"id\":\"floor\",\"materialId\":\"mat-carpet\"}", v1);
        var old = JsonSerializer.Deserialize<RoomGeometry>(v1, options)!;
        Assert.False(old.HasPanels());
        Assert.Equal("mat-carpet", old.Floor.MaterialId);
    }
}
