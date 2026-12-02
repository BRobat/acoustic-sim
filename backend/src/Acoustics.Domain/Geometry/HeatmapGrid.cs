namespace Acoustics.Domain.Geometry;

/// <summary>
/// The horizontal grid of heatmap cells over the floor plan's bounding box (spec §8.1 "grid").
/// The grid is centred in the box: with a 6 m wide room and 0.25 m spacing, Nx = 24 and OriginX = 0.125.
/// </summary>
public sealed record HeatmapGrid(double OriginX, double OriginZ, double SpacingM, int Nx, int Nz)
{
    public long Cells => (long)Nx * Nz;

    public double X(int i) => OriginX + i * SpacingM;
    public double Z(int k) => OriginZ + k * SpacingM;

    public static HeatmapGrid Create(IReadOnlyList<Vertex> vertices, double spacing)
    {
        double minX = vertices.Min(v => v.X), maxX = vertices.Max(v => v.X);
        double minZ = vertices.Min(v => v.Z), maxZ = vertices.Max(v => v.Z);
        (int nx, double ox) = Axis(minX, maxX - minX, spacing);
        (int nz, double oz) = Axis(minZ, maxZ - minZ, spacing);
        return new HeatmapGrid(ox, oz, spacing, nx, nz);
    }

    private static (int N, double Origin) Axis(double min, double width, double spacing)
    {
        int n = Math.Max(1, (int)Math.Floor(width / spacing + 1e-9));
        return (n, min + (width - (n - 1) * spacing) / 2);
    }
}
