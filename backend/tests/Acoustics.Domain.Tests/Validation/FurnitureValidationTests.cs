using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;
using Acoustics.Domain.Validation;
using static Acoustics.Domain.Tests.TestRooms;

namespace Acoustics.Domain.Tests.Validation;

/// <summary>Rules for furniture boxes (schema v4).</summary>
public sealed class FurnitureValidationTests
{
    private readonly RoomValidator _validator = new(new RoomValidationOptions(MaxFloorAreaM2: 1000));

    private IReadOnlyList<ValidationError> Validate(RoomGeometry g, IReadOnlyDictionary<string, MaterialProps>? materials = null) =>
        _validator.Validate(g, materials ?? TestRooms.Materials);

    private static ValidationError Single(IReadOnlyList<ValidationError> errors, string code) =>
        Assert.Single(errors, e => e.Code == code);

    [Fact]
    public void Boxes_inside_the_room_against_a_wall_and_each_other_are_valid()
    {
        // b touches the wall z = 0; c touches b; d is turned.
        var g = Rectangle().WithFurniture(Box("b", 4, 0.3, w: 1, d: 0.6), Box("c", 5, 0.3, w: 1, d: 0.6), Box("d", 4, 3, yaw: 30));
        Assert.Empty(Validate(g));
    }

    [Fact]
    public void Rated_furnishings_require_v6_and_six_bands()
    {
        var box = Box("b", 4, 2) with { FurnishingType = "bed", Rating = new("fixture", [1, 2, 3, 4, 5, 6]) };
        var g = Rectangle().WithFurniture(box) with { SchemaVersion = 6 };
        Assert.Empty(Validate(g));
        Single(Validate(g with { SchemaVersion = 5 }), ErrorCodes.UnsupportedSchemaVersion);
        Single(Validate(g with { Furniture = [box with { Rating = new("fixture", [1]) }] }), ErrorCodes.InvalidFurniture);
    }

    [Fact]
    public void Furniture_needs_schema_version_4() =>
        Single(Validate(Rectangle().WithFurniture(Box("b", 4, 2)) with { SchemaVersion = 3 }), ErrorCodes.UnsupportedSchemaVersion);

    [Fact]
    public void A_box_through_a_wall_is_rejected()
    {
        var error = Single(Validate(Rectangle().WithFurniture(Box("b", 5.8, 2))), ErrorCodes.FurnitureOutside);
        Assert.Equal(["b", "w-2"], error.Ids);
    }

    [Fact]
    public void A_box_around_a_column_or_inside_it_is_rejected()
    {
        var room = Rectangle().WithColumn(Square(3, 2, 0.4));
        Single(Validate(room.WithFurniture(Box("b", 3.2, 2.2, w: 1, d: 1))), ErrorCodes.FurnitureOutside);
        Single(Validate(room.WithFurniture(Box("b", 3.2, 2.2, w: 0.2, d: 0.2))), ErrorCodes.FurnitureOutside);
    }

    [Fact]
    public void Overlapping_boxes_are_rejected()
    {
        var error = Single(Validate(Rectangle().WithFurniture(Box("a", 3, 2), Box("b", 3.5, 2.2))), ErrorCodes.FurnitureOverlap);
        Assert.Equal(["a", "b"], error.Ids);
    }

    [Fact]
    public void A_box_up_to_the_ceiling_is_rejected()
    {
        Single(Validate(Rectangle().WithFurniture(Box("b", 4, 2, h: 3))), ErrorCodes.FurnitureCeiling);
        // A raised floor panel under the box lifts it into the ceiling.
        var stepped = Rectangle().WithFloor(Split("fs", AtX(3).A, AtX(3).B, Leaf("fL", "mat-carpet"), Leaf("fR", "mat-carpet", 1)));
        Single(Validate(stepped.WithFurniture(Box("b", 3, 2, w: 2, h: 2))), ErrorCodes.FurnitureCeiling);
        Assert.Empty(Validate(stepped.WithFurniture(Box("b", 1.5, 2, w: 1, h: 2))));
    }

    [Fact]
    public void Tiny_boxes_and_missing_materials_are_rejected()
    {
        Single(Validate(Rectangle().WithFurniture(Box("b", 4, 2, h: 0.01))), ErrorCodes.InvalidFurniture);
        Single(Validate(Rectangle().WithFurniture(Box("b", 4, 2, material: ""))), ErrorCodes.InvalidFurniture);
        var error = Single(Validate(Rectangle().WithFurniture(Box("b", 4, 2, material: "mat-nope"))), ErrorCodes.MaterialNotFound);
        Assert.Contains("b", error.Ids);
    }

    [Fact]
    public void A_receiver_inside_a_box_is_outside_the_room_and_one_just_above_is_too_close()
    {
        var g = Rectangle().WithFurniture(Box("b", 2, 2.5, h: 1.5));
        var error = Single(Validate(g), ErrorCodes.OutsideRoom);
        Assert.Contains("inside box b", error.Message);

        var above = g with { Receivers = [new Receiver("r-1", "Seat A", new Vec3(2, 1.55, 2.5))] };
        Single(Validate(above), ErrorCodes.TooCloseToSurface);
    }

    [Fact]
    public void Boxes_may_stack_and_float_but_not_overlap_in_3d()
    {
        // A desk: a top on four legs, and a box on the top.
        var desk = Rectangle().WithFurniture(
            Box("top", 4, 2, w: 1.2, d: 0.6, h: 0.05, elevation: 0.7),
            Box("l1", 3.45, 1.75, w: 0.05, d: 0.05, h: 0.7), Box("l2", 4.55, 1.75, w: 0.05, d: 0.05, h: 0.7),
            Box("l3", 3.45, 2.25, w: 0.05, d: 0.05, h: 0.7), Box("l4", 4.55, 2.25, w: 0.05, d: 0.05, h: 0.7),
            Box("lamp", 4, 2, w: 0.2, d: 0.2, h: 0.4, elevation: 0.75));
        Assert.Empty(Validate(desk));

        // A box under the table top but rising into it.
        Single(Validate(desk.WithFurniture(Box("x", 4, 2, w: 0.3, d: 0.3, h: 0.72))), ErrorCodes.FurnitureOverlap);
        // A floating box overlapping another one's height.
        Single(Validate(Rectangle().WithFurniture(Box("a", 4, 2, h: 1), Box("b", 4.2, 2, h: 0.5, elevation: 0.8))),
            ErrorCodes.FurnitureOverlap);
    }

    [Fact]
    public void A_negative_elevation_is_rejected() =>
        Single(Validate(Rectangle().WithFurniture(Box("b", 4, 2, elevation: -0.1))), ErrorCodes.InvalidFurniture);

    [Fact]
    public void Duplicate_box_ids_are_rejected() =>
        Single(Validate(Rectangle().WithFurniture(Box("w-1", 4, 2))), ErrorCodes.DuplicateId);
}
