using System.Text.Json;
using Acoustics.Domain.Errors;
using Acoustics.Domain.Rooms;
using Acoustics.Domain.Tests.Shared;

namespace Acoustics.Domain.Tests.Rooms;

public sealed class RoomTypesTests
{
    [Fact]
    public void Match_the_room_types_in_the_shared_targets_file()
    {
        using var json = JsonDocument.Parse(File.ReadAllText(SharedData.Dir("targets", "room-types.json")));
        var defaults = json.RootElement.GetProperty("markets").GetProperty("default").GetProperty("roomTypes");
        var ids = defaults.EnumerateObject().Select(p => p.Name).Order().ToList();
        Assert.Equal(ids, RoomTypes.All.Order().ToList());
        Assert.All(RoomTypes.All, id => Assert.True(id.Length <= RoomTypes.MaxLength));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("living-room")]
    [InlineData("cafe")]
    public void Accepts_known_ids_and_null(string? id) => RoomTypes.EnsureValid(id);

    [Theory]
    [InlineData("")]
    [InlineData("Living room")]
    [InlineData("garage")]
    public void Rejects_unknown_ids(string id)
    {
        var e = Assert.Throws<DomainValidationException>(() => RoomTypes.EnsureValid(id));
        Assert.Equal("room.unknown_type", Assert.Single(e.Errors).Code);
    }
}
