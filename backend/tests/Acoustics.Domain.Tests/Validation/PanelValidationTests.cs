using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;
using Acoustics.Domain.Validation;
using static Acoustics.Domain.Tests.TestRooms;

namespace Acoustics.Domain.Tests.Validation;

/// <summary>Rules for floor and ceiling panels (schema v3).</summary>
public sealed class PanelValidationTests
{
    private readonly RoomValidator _validator = new(new RoomValidationOptions(MaxFloorAreaM2: 1000));

    private IReadOnlyList<ValidationError> Validate(RoomGeometry g, IReadOnlyDictionary<string, MaterialProps>? materials = null) =>
        _validator.Validate(g, materials ?? TestRooms.Materials);

    private static ValidationError Single(IReadOnlyList<ValidationError> errors, string code) =>
        Assert.Single(errors, e => e.Code == code);

    private static PanelNode FloorStep(double raise = 0.5) =>
        Split("fs", AtX(3).A, AtX(3).B, Leaf("fL", "mat-carpet"), Leaf("fR", "mat-carpet", raise));

    [Fact]
    public void A_stepped_floor_and_a_gable_roof_are_valid()
    {
        double tilt = Math.Atan(1.5 / 3) * 180 / Math.PI;
        var g = Rectangle().WithFloor(FloorStep()).WithCeiling(Split("cs", AtX(3).A, AtX(3).B,
            Tilted("cL", "mat-tile", 2.5, (0, 4), (0, 0), tilt),
            Tilted("cR", "mat-tile", 2.5, (6, 0), (6, 4), tilt)));
        Assert.Empty(Validate(g));
    }

    [Fact]
    public void Panels_need_schema_version_3() =>
        Single(Validate(Rectangle().WithFloor(FloorStep()) with { SchemaVersion = 2 }), ErrorCodes.UnsupportedSchemaVersion);

    [Fact]
    public void A_ceiling_lower_than_half_a_metre_above_the_floor_is_rejected()
    {
        var g = Rectangle().WithFloor(FloorStep(raise: 2.7));
        var error = Single(Validate(g), ErrorCodes.Headroom);
        Assert.Contains("fR", error.Ids);
    }

    [Fact]
    public void A_sloped_ceiling_that_dips_into_the_floor_is_rejected()
    {
        // Falls by 45° from 3 m at x = 0: it reaches the floor at x = 3.
        var g = Rectangle().WithCeiling(Tilted("c", "mat-tile", 3, (0, 0), (0, 4), 45));
        Single(Validate(g), ErrorCodes.Headroom);
    }

    [Fact]
    public void A_tilt_steeper_than_60_degrees_is_rejected() =>
        Single(Validate(Rectangle().WithCeiling(Tilted("c", "mat-tile", 3, (0, 4), (0, 0), 61))), ErrorCodes.TiltOutOfRange);

    [Fact]
    public void A_cut_off_the_grid_is_rejected() =>
        Single(Validate(Rectangle().WithFloor(Split("fs", (3.05, 0), (3.05, 4), Leaf("a", "mat-carpet"), Leaf("b", "mat-carpet")))),
            ErrorCodes.CutOffGrid);

    [Fact]
    public void A_cut_through_one_point_is_rejected() =>
        Single(Validate(Rectangle().WithFloor(Split("fs", (3, 0), (3, 0), Leaf("a", "mat-carpet"), Leaf("b", "mat-carpet")))),
            ErrorCodes.InvalidCut);

    [Fact]
    public void A_split_without_a_right_part_is_rejected() =>
        Single(Validate(Rectangle().WithFloor(new PanelNode("fs", Cut: new CutLine(3, 0, 3, 4), Left: Leaf("a", "mat-carpet")))),
            ErrorCodes.InvalidPanel);

    [Fact]
    public void A_panel_without_a_material_is_rejected() =>
        Single(Validate(Rectangle().WithFloor(Split("fs", AtX(3).A, AtX(3).B, Leaf("a", "mat-carpet"), new PanelNode("b")))),
            ErrorCodes.InvalidPanel);

    [Fact]
    public void Panel_ids_must_be_unique() =>
        Single(Validate(Rectangle().WithFloor(Split("fs", AtX(3).A, AtX(3).B, Leaf("w-1", "mat-carpet"), Leaf("b", "mat-carpet")))),
            ErrorCodes.DuplicateId);

    [Fact]
    public void Every_panel_material_must_exist()
    {
        var error = Single(Validate(Rectangle().WithFloor(Split("fs", AtX(3).A, AtX(3).B, Leaf("a", "mat-carpet"), Leaf("b", "mat-nope")))),
            ErrorCodes.MaterialNotFound);
        Assert.Equal(["b"], error.Ids);
    }

    [Fact]
    public void A_receiver_under_a_raised_floor_is_outside_the_room()
    {
        var g = Rectangle().WithFloor(FloorStep()) with { Receivers = [new Receiver("r-1", "A", new Vec3(4, 0.3, 2))] };
        Assert.Equal(["r-1"], Single(Validate(g), ErrorCodes.OutsideRoom).Ids);
    }

    [Fact]
    public void A_receiver_too_close_to_a_riser_is_rejected()
    {
        var g = Rectangle().WithFloor(FloorStep()) with { Receivers = [new Receiver("r-1", "A", new Vec3(2.95, 0.3, 2))] };
        Assert.Equal(["r-1"], Single(Validate(g), ErrorCodes.TooCloseToSurface).Ids);
    }

    [Fact]
    public void A_receiver_too_close_to_a_sloped_ceiling_is_rejected()
    {
        // Rises from 2 m at x = 0 by 45°; at x = 1 it is 3 m high. The point is 0.05·√2 ≈ 0.07 m from it.
        var g = Rectangle().WithCeiling(Tilted("c", "mat-tile", 2, (0, 4), (0, 0), 45))
            with { Receivers = [new Receiver("r-1", "A", new Vec3(1, 2.9, 2))] };
        Single(Validate(g), ErrorCodes.TooCloseToSurface);
    }

    [Fact]
    public void The_heatmap_height_is_measured_from_the_local_floor()
    {
        // The ceiling is 3 m everywhere and the floor rises to 0.5 m: 2.8 m still fits over the low half.
        var ok = Rectangle().WithFloor(FloorStep()) with { Heatmap = new HeatmapSettings(2.8) };
        Assert.Empty(Validate(ok));

        var tooHigh = Rectangle().WithFloor(Leaf("f", "mat-carpet", 0.5)) with { Heatmap = new HeatmapSettings(2.6) };
        Single(Validate(tooHigh), ErrorCodes.HeatmapOutOfRange);
    }

    [Fact]
    public void Normalising_the_orientation_keeps_the_panels()
    {
        var g = Rectangle().WithFloor(FloorStep());
        var reversed = g with { Vertices = g.Vertices.Reverse().ToArray() };
        var fixedUp = GeometryNormalizer.NormalizeOrientation(reversed);
        Assert.Same(g.Floor, fixedUp.Floor);
    }
}
