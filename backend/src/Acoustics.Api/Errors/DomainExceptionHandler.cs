using Acoustics.Domain.Errors;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;

namespace Acoustics.Api.Errors;

/// <summary>
/// Turns domain exceptions into RFC 9457 ProblemDetails responses (spec §4, §10.2).
/// Runs inside UseExceptionHandler(); anything it doesn't recognise falls through to a generic 500.
/// </summary>
public sealed class DomainExceptionHandler(IProblemDetailsService problemDetails) : IExceptionHandler
{
    private const string TypeBase = "https://acoustic-sim/errors/";

    public async ValueTask<bool> TryHandleAsync(HttpContext http, Exception exception, CancellationToken ct)
    {
        ProblemDetails? problem = exception switch
        {
            DomainValidationException e => new ProblemDetails
            {
                Type = TypeBase + "validation",
                Title = e.Title,
                Status = StatusCodes.Status422UnprocessableEntity,
                Extensions = { ["errors"] = e.Errors },
            },
            NotFoundException e => new ProblemDetails
            {
                Type = TypeBase + "not-found",
                Title = "Not found",
                Status = StatusCodes.Status404NotFound,
                Detail = e.Message,
            },
            ConflictException e => new ProblemDetails
            {
                Type = TypeBase + "conflict",
                Title = "Conflict",
                Status = StatusCodes.Status409Conflict,
                Detail = e.Message,
            },
            LimitExceededException e => new ProblemDetails
            {
                Type = TypeBase + "limit",
                Title = "Limit exceeded",
                Status = e.Kind == LimitKind.TooManyActiveJobs
                    ? StatusCodes.Status429TooManyRequests
                    : StatusCodes.Status422UnprocessableEntity,
                Detail = e.Message,
                Extensions = { ["code"] = e.Code },
            },
            // Malformed JSON, missing required fields, wrong types. In Development ASP.NET throws instead of
            // returning a bare 400, so we turn it into a proper 400 here.
            BadHttpRequestException e => new ProblemDetails
            {
                Type = TypeBase + "bad-request",
                Title = "Bad request",
                Status = e.StatusCode,
                Detail = e.InnerException?.Message ?? e.Message,
            },
            _ => null,
        };

        if (problem is null) return false;

        http.Response.StatusCode = problem.Status!.Value;
        return await problemDetails.TryWriteAsync(new ProblemDetailsContext
        {
            HttpContext = http,
            ProblemDetails = problem,
            Exception = exception,
        });
    }
}
