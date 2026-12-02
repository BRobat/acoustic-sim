using Acoustics.Api.Auth;
using Acoustics.Domain;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace Acoustics.Api.Simulations;

/// <summary>
/// /hubs/simulations (spec §5.5). Server → client only: each connection joins its user's group,
/// so every open tab of that user receives the job events.
/// </summary>
[Authorize]
public sealed class SimulationHub : Hub
{
    public static string GroupFor(Guid userId) => $"user:{userId}";

    public override async Task OnConnectedAsync()
    {
        if (CurrentUser.TryGetId(Context.User) is { } userId)
            await Groups.AddToGroupAsync(Context.ConnectionId, GroupFor(userId));
        await base.OnConnectedAsync();
    }
}

public sealed record JobStatusEvent(Guid JobId, Guid RunId, JobStatus Status, double Progress, string Stage, double? EtaSeconds);
public sealed record JobCompletedEvent(Guid JobId, Guid RunId, SimulationMethod Method);
public sealed record JobFailedEvent(Guid JobId, Guid RunId, string Error);

/// <summary>Sends job events to a user. Today straight through SignalR; later via Postgres NOTIFY (spec §6.6).</summary>
public interface IJobNotifier
{
    Task StatusAsync(Guid userId, JobStatusEvent e, CancellationToken ct);
    Task CompletedAsync(Guid userId, JobCompletedEvent e, CancellationToken ct);
    Task FailedAsync(Guid userId, JobFailedEvent e, CancellationToken ct);
}

/// <summary>
/// <c>IHubContext&lt;T&gt;</c> lets code outside the hub (services, the worker) push messages.
/// A lost notification is not fatal (clients can always re-read the job), so failures are only logged.
/// </summary>
public sealed class SignalRJobNotifier(IHubContext<SimulationHub> hub, ILogger<SignalRJobNotifier> log) : IJobNotifier
{
    public Task StatusAsync(Guid userId, JobStatusEvent e, CancellationToken ct) => SendAsync(userId, "jobStatus", e, ct);
    public Task CompletedAsync(Guid userId, JobCompletedEvent e, CancellationToken ct) => SendAsync(userId, "jobCompleted", e, ct);
    public Task FailedAsync(Guid userId, JobFailedEvent e, CancellationToken ct) => SendAsync(userId, "jobFailed", e, ct);

    private async Task SendAsync(Guid userId, string method, object payload, CancellationToken ct)
    {
        try
        {
            await hub.Clients.Group(SimulationHub.GroupFor(userId)).SendAsync(method, payload, ct);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogWarning(e, "Could not send {Event} to user {UserId}", method, userId);
        }
    }
}
