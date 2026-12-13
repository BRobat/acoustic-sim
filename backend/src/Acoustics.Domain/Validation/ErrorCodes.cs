namespace Acoustics.Domain.Validation;

/// <summary>The stable error codes from spec §4. The frontend switches on these strings.</summary>
public static class ErrorCodes
{
    public const string UnsupportedSchemaVersion = "geometry.unsupported_schema_version";
    public const string DuplicateId = "geometry.duplicate_id";
    public const string InvalidSnapStep = "geometry.invalid_snap_step";
    public const string TooFewVertices = "geometry.too_few_vertices";
    public const string WallCountMismatch = "geometry.wall_count_mismatch";
    public const string WallTooShort = "geometry.wall_too_short";
    public const string OffGrid = "geometry.off_grid";
    public const string SelfIntersection = "geometry.self_intersection";
    public const string Orientation = "geometry.orientation";
    public const string HoleOutside = "geometry.hole_outside";
    public const string HeightOutOfRange = "geometry.height_out_of_range";
    public const string TooLarge = "geometry.too_large";
    public const string PanelsNotSupported = "geometry.panels_not_supported";
    public const string InvalidPanel = "geometry.invalid_panel";
    public const string InvalidCut = "geometry.invalid_cut";
    public const string CutOffGrid = "geometry.cut_off_grid";
    public const string TiltOutOfRange = "geometry.tilt_out_of_range";
    public const string Headroom = "geometry.headroom";
    public const string InvalidFurniture = "geometry.invalid_furniture";
    public const string FurnitureOutside = "geometry.furniture_outside";
    public const string FurnitureOverlap = "geometry.furniture_overlap";
    public const string FurnitureCeiling = "geometry.furniture_ceiling";
    public const string InvalidOpening = "geometry.invalid_opening";
    public const string OpeningOverlap = "geometry.opening_overlap";

    public const string OutsideRoom = "placement.outside_room";
    public const string TooCloseToSurface = "placement.too_close_to_surface";

    public const string InvalidSourceLevel = "source.invalid_level";

    public const string MaterialNotFound = "material.not_found";
    public const string MaterialOutOfRange = "material.out_of_range";

    public const string UnknownRoomType = "room.unknown_type";

    public const string EnvironmentOutOfRange = "environment.out_of_range";
    public const string HeatmapOutOfRange = "heatmap.out_of_range";

    // Run limits (spec §6.7); used by LimitExceededException.
    public const string LimitFdtdCells = "limit.fdtd_cells";
    public const string LimitRayCount = "limit.ray_count";
    public const string LimitIsmOrder = "limit.ism_order";
    public const string LimitActiveJobs = "limit.active_jobs";
}
