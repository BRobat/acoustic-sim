using Acoustics.Domain.Validation;

namespace Acoustics.Domain.Errors;

// Domain-level failures. The API maps them to ProblemDetails (spec §10.2):
// DomainValidationException → 422, NotFoundException → 404, LimitExceededException → 422 or 429.

/// <summary>One or more business rules failed. Carries every error so the client can show them all.</summary>
public sealed class DomainValidationException(IReadOnlyList<ValidationError> errors, string title = "Room geometry is invalid")
    : Exception(title)
{
    public IReadOnlyList<ValidationError> Errors { get; } = errors;
    public string Title { get; } = title;
}

/// <summary>The resource does not exist, or the current user is not allowed to see it (same answer on purpose).</summary>
public sealed class NotFoundException(string resource, object id)
    : Exception($"{resource} '{id}' was not found")
{
    public string Resource { get; } = resource;
    public object ResourceId { get; } = id;
}

public enum LimitKind
{
    /// <summary>The run is too big (cells, rays, IR length…). Maps to 422.</summary>
    RunTooLarge,

    /// <summary>The user already has the maximum number of active jobs. Maps to 429.</summary>
    TooManyActiveJobs,
}

public sealed class LimitExceededException(LimitKind kind, string code, string message) : Exception(message)
{
    public LimitKind Kind { get; } = kind;
    public string Code { get; } = code;
}

/// <summary>The request conflicts with the current state, e.g. saving on top of an outdated version. Maps to 409.</summary>
public sealed class ConflictException(string message) : Exception(message);
