using Acoustics.Domain.Results;

namespace Acoustics.Infrastructure.Persistence.Entities;

/// <summary>A succeeded job's metadata (spec §8.1). The large arrays live in the blob store under <see cref="BlobPrefix"/>.</summary>
public sealed class SimulationResult
{
    public Guid JobId { get; set; }
    public required ResultMetadata Metadata { get; set; }
    public required string BlobPrefix { get; set; }
    public long TotalBytes { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}
