using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace Acoustics.Api.Tests.Infrastructure;

public static class SimulationHelpers
{
    /// <summary>Creates a room (version 1) and returns its id.</summary>
    public static async Task<string> CreateRoomAsync(this HttpClient client, string sourceName = "Speaker L", bool angled = false)
    {
        var geometry = angled ? TestData.AngledGeometry(sourceName) : TestData.Geometry(sourceName: sourceName);
        var created = await (await client.PostAsJsonAsync("/api/rooms",
            new { name = "Sim room", geometry })).ExpectAsync(HttpStatusCode.Created);
        return created!["id"]!.GetValue<string>();
    }

    public static object RunBody(string roomId, string[] methods, object? overrides = null) =>
        new { roomId, versionNo = 1, methods, preset = "Draft", overrides };

    /// <summary>Starts a run and returns the job ids in method order (Geometric before Wave).</summary>
    public static async Task<string[]> StartAsync(this HttpClient client, string roomId, params string[] methods)
    {
        var started = await (await client.PostAsJsonAsync("/api/simulations", RunBody(roomId, methods))).ExpectAsync(HttpStatusCode.Accepted);
        return started!["jobs"]!.AsArray().Select(j => j!["jobId"]!.GetValue<string>()).ToArray();
    }

    /// <summary>Polls the job until it reaches <paramref name="status"/> (fails after 15 s).</summary>
    public static async Task<JsonNode> WaitForAsync(this HttpClient client, string jobId, string status)
    {
        var deadline = DateTime.UtcNow.AddSeconds(15);
        JsonNode? job = null;
        while (DateTime.UtcNow < deadline)
        {
            job = await (await client.GetAsync($"/api/simulations/jobs/{jobId}")).ExpectAsync(HttpStatusCode.OK);
            if (job!["status"]!.GetValue<string>() == status) return job;
            await Task.Delay(50);
        }
        throw new TimeoutException($"Job {jobId} did not reach {status}; last state: {job?.ToJsonString()}");
    }

    public static async Task CancelAsync(this HttpClient client, string jobId) =>
        await (await client.PostAsync($"/api/simulations/jobs/{jobId}/cancel", null)).ExpectAsync(HttpStatusCode.Accepted);
}
