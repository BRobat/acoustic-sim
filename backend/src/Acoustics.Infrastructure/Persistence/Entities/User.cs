namespace Acoustics.Infrastructure.Persistence.Entities;

/// <summary>A signed-in person. Created the first time they sign in with Google (spec §3.1, §10.1).</summary>
public sealed class User
{
    public Guid Id { get; set; }

    /// <summary>Google's stable account id (the <c>sub</c> claim). Unique.</summary>
    public required string GoogleSubject { get; set; }

    public required string Email { get; set; }
    public required string DisplayName { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}
