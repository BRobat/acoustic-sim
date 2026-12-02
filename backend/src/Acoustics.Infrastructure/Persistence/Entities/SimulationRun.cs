using Acoustics.Domain;
using Acoustics.Domain.Simulation;

namespace Acoustics.Infrastructure.Persistence.Entities;

/// <summary>One click on "Run": the resolved settings plus one job per method.</summary>
public sealed class SimulationRun
{
    public Guid Id { get; set; }
    public Guid RoomVersionId { get; set; }
    public RoomVersion? RoomVersion { get; set; }
    public Guid OwnerId { get; set; }
    public SimulationPreset Preset { get; set; }
    public required SimulationSettings Settings { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public List<SimulationJob> Jobs { get; set; } = [];
}
