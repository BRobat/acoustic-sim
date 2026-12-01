using System.Security.Claims;

namespace Acoustics.Api.Auth;

/// <summary>Claim types we add to the signed-in user.</summary>
public static class AppClaims
{
    /// <summary>Our own <c>users.id</c> (not Google's subject).</summary>
    public const string UserId = "uid";
}

/// <summary>The user making the current request. Inject it into endpoints and services.</summary>
public interface ICurrentUser
{
    /// <summary>The signed-in user's id. Throws if nobody is signed in (endpoints require authorization first).</summary>
    Guid Id { get; }
}

/// <summary>Reads the user id from the <c>uid</c> claim of <c>HttpContext.User</c>. Scoped: one per request.</summary>
public sealed class CurrentUser(IHttpContextAccessor accessor) : ICurrentUser
{
    public Guid Id =>
        TryGetId(accessor.HttpContext?.User) ?? throw new InvalidOperationException("No signed-in user on this request.");

    public static Guid? TryGetId(ClaimsPrincipal? principal) =>
        Guid.TryParse(principal?.FindFirstValue(AppClaims.UserId), out var id) ? id : null;
}
