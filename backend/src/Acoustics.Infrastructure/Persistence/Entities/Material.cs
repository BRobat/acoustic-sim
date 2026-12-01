namespace Acoustics.Infrastructure.Persistence.Entities;

/// <summary>A surface material. <see cref="OwnerId"/> = null means built-in (seeded, visible to everyone).</summary>
public sealed class Material
{
    public Guid Id { get; set; }
    public Guid? OwnerId { get; set; }
    public required string Name { get; set; }
    public required string Category { get; set; }

    /// <summary>Random-incidence absorption α for the 6 bands 125 Hz … 4 kHz.</summary>
    public required double[] Absorption { get; set; }

    public double Scattering { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}
