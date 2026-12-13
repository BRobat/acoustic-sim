using Acoustics.Domain.Errors;
using Acoustics.Domain.Validation;

namespace Acoustics.Domain.Rooms;

/// <summary>
/// What a room is used for: drives the verdict's target in the frontend. Room metadata, not geometry. The ids
/// mirror the room types in <c>shared/targets/room-types.json</c> (a test keeps them in sync).
/// </summary>
public static class RoomTypes
{
    public const int MaxLength = 40;

    public static readonly IReadOnlyList<string> All =
        ["living-room", "bedroom", "home-office", "kitchen-dining", "small-office", "cafe"];

    public static bool IsKnown(string? id) => id is not null && All.Contains(id);

    /// <summary>Null means "not chosen yet" and is allowed; anything else must be a known id.</summary>
    public static void EnsureValid(string? id)
    {
        if (id is null || IsKnown(id)) return;
        throw new DomainValidationException(
            [new ValidationError(ErrorCodes.UnknownRoomType, $"Unknown room type '{id}'. Known: {string.Join(", ", All)}.")],
            "Room is invalid");
    }
}
