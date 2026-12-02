using Acoustics.Domain;

namespace Acoustics.Infrastructure.Persistence.Entities;

/// <summary>One solver execution, and the queue entry for it (spec §6).</summary>
public sealed class SimulationJob
{
    public Guid Id { get; set; }
    public Guid RunId { get; set; }
    public SimulationRun? Run { get; set; }
    public SimulationMethod Method { get; set; }
    public JobStatus Status { get; set; }
    public float Progress { get; set; }
    public string Stage { get; set; } = "";
    public bool CancelRequested { get; set; }
    public string? WorkerId { get; set; }
    public DateTimeOffset? HeartbeatAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? StartedAt { get; set; }
    public DateTimeOffset? FinishedAt { get; set; }
    public string? Error { get; set; }
    public SimulationResult? Result { get; set; }
}
