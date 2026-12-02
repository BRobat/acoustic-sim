using System.ComponentModel.DataAnnotations;

namespace Acoustics.Api.Options;

/// <summary>
/// The Google OAuth client (spec §10.1, §10.3). Keep both values in <c>dotnet user-secrets</c> (dev)
/// or environment variables (deploy), never in appsettings. The app refuses to start without them.
/// </summary>
public sealed class GoogleAuthOptions
{
    public const string Section = "Authentication:Google";

    [Required] public string ClientId { get; init; } = "";
    [Required] public string ClientSecret { get; init; } = "";
}
