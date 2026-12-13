namespace Acoustics.Infrastructure.Persistence.Entities;

/// <summary>A user's room: a named container for its immutable versions.</summary>
public sealed class Room
{
    public Guid Id { get; set; }
    public Guid OwnerId { get; set; }
    public required string Name { get; set; }

    /// <summary>What the room is used for (<c>RoomTypes</c>); null until the user chooses. Not versioned.</summary>
    public string? RoomType { get; set; }
    public int LatestVersionNo { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }

    public List<RoomVersion> Versions { get; } = [];
}
