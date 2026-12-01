using Acoustics.Infrastructure.Persistence.Entities;

namespace Acoustics.Infrastructure.Persistence;

/// <summary>
/// The built-in material library, seeded by a migration (spec §9). Ids are fixed so they never change.
///
/// Absorption sources: representative random-incidence values as reproduced in widely used tables, chiefly
///   [E] F. A. Everest &amp; K. C. Pohlmann, "Master Handbook of Acoustics", absorption coefficient appendix;
///   [L] M. Long, "Architectural Acoustics", Table of absorption coefficients;
///   [V] M. Vorländer, "Auralization", Appendix (absorption and scattering data).
/// Values above 0.99 (Sabine coefficients can exceed 1) are capped at 0.99 (rule M2).
/// Scattering: typical estimates for the surface type ([V]: ≈0.05–0.1 for flat surfaces, ≈0.7 for audience areas).
/// These are starting points for simulation, not certified data for a specific product.
/// </summary>
public static class BuiltInMaterials
{
    private static readonly DateTimeOffset Seeded = new(2026, 12, 1, 0, 0, 0, TimeSpan.Zero);

    public static readonly Guid ConcretePainted = Guid.Parse("0b1e0000-0000-4000-8000-000000000001");
    public static readonly Guid Brick = Guid.Parse("0b1e0000-0000-4000-8000-000000000002");
    public static readonly Guid Plasterboard = Guid.Parse("0b1e0000-0000-4000-8000-000000000003");
    public static readonly Guid Glass = Guid.Parse("0b1e0000-0000-4000-8000-000000000004");
    public static readonly Guid WoodPanel = Guid.Parse("0b1e0000-0000-4000-8000-000000000005");
    public static readonly Guid CarpetOnConcrete = Guid.Parse("0b1e0000-0000-4000-8000-000000000006");
    public static readonly Guid HeavyCurtain = Guid.Parse("0b1e0000-0000-4000-8000-000000000007");
    public static readonly Guid AcousticTile = Guid.Parse("0b1e0000-0000-4000-8000-000000000008");
    public static readonly Guid MineralWool50 = Guid.Parse("0b1e0000-0000-4000-8000-000000000009");
    public static readonly Guid AudienceSeats = Guid.Parse("0b1e0000-0000-4000-8000-00000000000a");
    public static readonly Guid Parquet = Guid.Parse("0b1e0000-0000-4000-8000-00000000000b");

    public static IReadOnlyList<Material> All { get; } =
    [
        // [E] "Concrete block, painted"
        Make(ConcretePainted, "Concrete (painted)", "Wall", [0.10, 0.05, 0.06, 0.07, 0.09, 0.08], 0.05),
        // [E] "Brick, unglazed"
        Make(Brick, "Brick", "Wall", [0.03, 0.03, 0.03, 0.04, 0.05, 0.07], 0.10),
        // [E] "Gypsum board, 1/2 in. nailed to 2×4 studs, 16 in. o.c."
        Make(Plasterboard, "Plasterboard on studs", "Wall", [0.29, 0.10, 0.05, 0.04, 0.07, 0.09], 0.05),
        // [E] "Glass, ordinary window"
        Make(Glass, "Glass (window)", "Glazing", [0.35, 0.25, 0.18, 0.12, 0.07, 0.04], 0.05),
        // [E] "Plywood paneling, 3/8 in. thick"
        Make(WoodPanel, "Wood panel", "Wall", [0.28, 0.22, 0.17, 0.09, 0.10, 0.11], 0.10),
        // [E] "Carpet, heavy, on concrete"
        Make(CarpetOnConcrete, "Carpet on concrete", "Floor", [0.02, 0.06, 0.14, 0.37, 0.60, 0.65], 0.10),
        // [E] "Heavy velour, 18 oz/sq yd, draped to half area"
        Make(HeavyCurtain, "Heavy curtain", "Absorber", [0.14, 0.35, 0.55, 0.72, 0.70, 0.65], 0.30),
        // [L] suspended mineral-fibre acoustic ceiling tile, typical
        Make(AcousticTile, "Acoustic ceiling tile", "Ceiling", [0.70, 0.66, 0.72, 0.92, 0.88, 0.75], 0.10),
        // [L] 50 mm glass/mineral-fibre board (≈48 kg/m³) on rigid backing; 0.17, 0.86, 1.14, 1.07, 1.02, 0.98 capped at 0.99
        Make(MineralWool50, "Mineral wool panel 50 mm", "Absorber", [0.17, 0.86, 0.99, 0.99, 0.99, 0.98], 0.10),
        // [E] "Audience, seated in upholstered seats"
        Make(AudienceSeats, "Audience / upholstered seats", "Furnishing", [0.39, 0.57, 0.80, 0.94, 0.92, 0.87], 0.70),
        // [V] "Parquet on concrete"
        Make(Parquet, "Parquet", "Floor", [0.04, 0.04, 0.07, 0.06, 0.06, 0.07], 0.05),
    ];

    private static Material Make(Guid id, string name, string category, double[] absorption, double scattering) => new()
    {
        Id = id,
        OwnerId = null,
        Name = name,
        Category = category,
        Absorption = absorption,
        Scattering = scattering,
        CreatedAt = Seeded,
    };
}
