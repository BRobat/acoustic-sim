using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Acoustics.Api.Tests.Infrastructure;
using Acoustics.Domain;
using Acoustics.Infrastructure.Jobs;
using Acoustics.Infrastructure.Persistence;
using Acoustics.Infrastructure.Persistence.Entities;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Acoustics.Api.Tests;

[Collection(ApiCollection.Name)]
public sealed class SimulationTests(ApiFactory factory)
{
    [Fact]
    public async Task Estimate_covers_only_the_requested_methods()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var roomId = await client.CreateRoomAsync();

        var estimate = await (await client.PostAsJsonAsync("/api/simulations/estimate", SimulationHelpers.RunBody(roomId, ["Wave"])))
            .ExpectAsync(HttpStatusCode.OK);

        Assert.Null(estimate!["geometric"]);
        var wave = estimate["wave"]!;
        Assert.True(wave["cells"]!.GetValue<long>() > 0);
        Assert.Equal(455, wave["validUpToHz"]!.GetValue<double>(), 6); // Draft: 0.65 · 700 Hz
        Assert.True(wave["withinLimits"]!.GetValue<bool>());
        Assert.False(wave["approximateGeometry"]!.GetValue<bool>());
        Assert.Contains("Limits disabled (Development)", estimate["warnings"]!.AsArray().Select(w => w!.GetValue<string>()));
    }

    [Fact]
    public async Task A_room_with_an_angled_wall_saves_and_its_wave_estimate_is_approximate()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var roomId = await client.CreateRoomAsync(angled: true); // 201, no longer 422 geometry.not_rectilinear

        var estimate = await (await client.PostAsJsonAsync("/api/simulations/estimate", SimulationHelpers.RunBody(roomId, ["Wave"])))
            .ExpectAsync(HttpStatusCode.OK);
        Assert.True(estimate!["wave"]!["approximateGeometry"]!.GetValue<bool>());
    }

    [Theory]
    [InlineData("Geometric")]
    [InlineData("Wave")]
    public async Task The_real_solvers_run_a_room_with_a_column(string method)
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var geometry = TestData.ColumnGeometry();
        geometry["sources"]![0]!["name"] = TestSolver.Real;
        var roomId = (await (await client.PostAsJsonAsync("/api/rooms", new { name = "Column", geometry }))
            .ExpectAsync(HttpStatusCode.Created))!["id"]!.GetValue<string>();

        var started = await (await client.PostAsJsonAsync("/api/simulations",
            SimulationHelpers.RunBody(roomId, [method], new { fdtdGridMaxHz = 340, heatmapSpacingM = 0.5 }))).ExpectAsync(HttpStatusCode.Accepted);
        var jobId = started!["jobs"]![0]!["jobId"]!.GetValue<string>();
        await client.WaitForAsync(jobId, "Succeeded");

        var result = await (await client.GetAsync($"/api/simulations/jobs/{jobId}/result")).ExpectAsync(HttpStatusCode.OK);
        Assert.Equal((24 - 1) * 3, result!["room"]!["volume"]!.GetValue<double>(), 6);
        Assert.False(result["approximateGeometry"]!.GetValue<bool>());

        // The 0.5 m heatmap cells around (2.5, 2.5) are inside the column.
        var grid = result["grid"]!;
        var mask = await client.GetByteArrayAsync($"/api/simulations/jobs/{jobId}/result/blobs/{grid["maskBlob"]!.GetValue<string>()}");
        int nx = grid["nx"]!.GetValue<int>();
        double ox = grid["originX"]!.GetValue<double>(), oz = grid["originZ"]!.GetValue<double>(), d = grid["spacingM"]!.GetValue<double>();
        int i = (int)Math.Round((2.25 - ox) / d), k = (int)Math.Round((2.25 - oz) / d);
        Assert.Equal(0, mask[k * nx + i]);
        Assert.Equal(1, mask[k * nx + i - 2]);
    }

    [Fact]
    public async Task A_run_completes_and_serves_its_results_and_blobs()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var roomId = await client.CreateRoomAsync();
        var jobs = await client.StartAsync(roomId, "Wave", "Geometric");
        Assert.Equal(2, jobs.Length);

        foreach (var jobId in jobs)
        {
            await client.WaitForAsync(jobId, "Succeeded");
            var result = await (await client.GetAsync($"/api/simulations/jobs/{jobId}/result")).ExpectAsync(HttpStatusCode.OK);
            Assert.Equal(jobId, result!["jobId"]!.GetValue<string>());

            foreach (var blob in result["blobs"]!.AsArray())
            {
                var name = blob!["name"]!.GetValue<string>();
                var response = await client.GetAsync($"/api/simulations/jobs/{jobId}/result/blobs/{name}");
                var bytes = await response.Content.ReadAsByteArrayAsync();

                Assert.Equal(HttpStatusCode.OK, response.StatusCode);
                Assert.Equal(blob["bytes"]!.GetValue<long>(), bytes.LongLength);
                var cache = response.Headers.CacheControl!;
                Assert.True(cache.Private);
                Assert.Equal(TimeSpan.FromDays(365), cache.MaxAge);
                Assert.Contains(cache.Extensions, e => e.Name == "immutable");
                Assert.False(response.Headers.Contains("Set-Cookie")); // no XSRF token → stays cacheable
            }
        }

        var geometric = await (await client.GetAsync($"/api/simulations/jobs/{jobs[0]}/result")).ExpectAsync(HttpStatusCode.OK);
        Assert.Equal("RayPaths", geometric!["animation"]!["kind"]!.GetValue<string>());
        Assert.Equal("Geometric", geometric["method"]!.GetValue<string>());

        var runs = await (await client.GetAsync($"/api/simulations?roomId={roomId}&versionNo=1")).ExpectAsync(HttpStatusCode.OK);
        var run = runs!.AsArray().Single()!;
        Assert.Equal(["Geometric", "Wave"], run["jobs"]!.AsArray().Select(j => j!["method"]!.GetValue<string>()));
        Assert.Equal("Draft", run["preset"]!.GetValue<string>());

        var versions = await (await client.GetAsync($"/api/rooms/{roomId}/versions")).ExpectAsync(HttpStatusCode.OK);
        Assert.True(versions![0]!["hasResults"]!.GetValue<bool>());
    }

    [Theory]
    [InlineData("Geometric", 6, false)]
    [InlineData("Wave", 1, false)] // a coarse 340 Hz grid to keep the test short: valid up to 221 Hz
    [InlineData("Geometric", 6, true)]
    [InlineData("Wave", 1, true)]
    public async Task The_real_solvers_run_through_the_pipeline(string method, int validBands, bool angled)
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var body = SimulationHelpers.RunBody(await client.CreateRoomAsync(TestSolver.Real, angled), [method], new { fdtdGridMaxHz = 340 });
        var started = await (await client.PostAsJsonAsync("/api/simulations", body)).ExpectAsync(HttpStatusCode.Accepted);
        var jobId = started!["jobs"]![0]!["jobId"]!.GetValue<string>();
        await client.WaitForAsync(jobId, "Succeeded");

        var result = await (await client.GetAsync($"/api/simulations/jobs/{jobId}/result")).ExpectAsync(HttpStatusCode.OK);
        Assert.Equal(angled && method == "Wave", result!["approximateGeometry"]!.GetValue<bool>());
        var receiver = result["receivers"]![0]!;
        var t30 = receiver["bands"]!["t30"]!.AsArray();
        Assert.Equal(validBands, t30.Count(t => t is not null));
        Assert.All(t30.Take(validBands), t => Assert.InRange(t!.GetValue<double>(), 0.05, 5));
        Assert.Equal(validBands == 6, receiver["sti"] is not null);
        foreach (var blob in result["blobs"]!.AsArray())
        {
            var bytes = await client.GetByteArrayAsync($"/api/simulations/jobs/{jobId}/result/blobs/{blob!["name"]!.GetValue<string>()}");
            Assert.Equal(blob["bytes"]!.GetValue<long>(), bytes.LongLength);
        }
    }

    [Fact]
    public async Task Unknown_blob_names_and_unfinished_results_are_404()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var roomId = await client.CreateRoomAsync();
        var jobId = (await client.StartAsync(roomId, "Geometric"))[0];
        await client.WaitForAsync(jobId, "Succeeded");

        await (await client.GetAsync($"/api/simulations/jobs/{jobId}/result/blobs/..%2F..%2Fsecret")).ExpectAsync(HttpStatusCode.NotFound);
        await (await client.GetAsync($"/api/simulations/jobs/{jobId}/result/blobs/grid.nope")).ExpectAsync(HttpStatusCode.NotFound);
        await (await client.GetAsync($"/api/simulations/jobs/{Guid.NewGuid()}/result")).ExpectAsync(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Queued_and_running_jobs_can_be_cancelled()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var blockingRoom = await client.CreateRoomAsync(TestSolver.Block);
        var running = (await client.StartAsync(blockingRoom, "Geometric"))[0];
        try
        {
            await client.WaitForAsync(running, "Running");

            // The single worker is busy, so this one waits in the queue and is cancelled immediately.
            var queued = (await client.StartAsync(await client.CreateRoomAsync(), "Geometric"))[0];
            await client.CancelAsync(queued);
            var cancelledJob = await client.WaitForAsync(queued, "Cancelled");
            Assert.Null(cancelledJob["startedAt"]); // never ran
        }
        finally
        {
            await client.CancelAsync(running); // the worker sees the flag at its next heartbeat
        }

        await client.WaitForAsync(running, "Cancelled");
        await (await client.GetAsync($"/api/simulations/jobs/{running}/result")).ExpectAsync(HttpStatusCode.NotFound);
        Assert.False(Directory.Exists(Path.Combine(factory.BlobRoot, "results", running)));

        // Cancelling a finished job is a harmless no-op.
        await client.CancelAsync(running);
    }

    [Fact]
    public async Task A_solver_error_marks_the_job_failed()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var jobId = (await client.StartAsync(await client.CreateRoomAsync(TestSolver.Explode), "Wave"))[0];

        var job = await client.WaitForAsync(jobId, "Failed");
        Assert.Equal("Solver error: boom", job["error"]!.GetValue<string>());
    }

    [Fact]
    public async Task Other_users_cannot_see_or_cancel_jobs()
    {
        var (alice, _) = await factory.CreateUserClientAsync();
        var (bob, _) = await factory.CreateUserClientAsync();
        var roomId = await alice.CreateRoomAsync();
        var jobId = (await alice.StartAsync(roomId, "Geometric"))[0];
        await alice.WaitForAsync(jobId, "Succeeded");

        await (await bob.GetAsync($"/api/simulations/jobs/{jobId}")).ExpectAsync(HttpStatusCode.NotFound);
        await (await bob.GetAsync($"/api/simulations/jobs/{jobId}/result")).ExpectAsync(HttpStatusCode.NotFound);
        await (await bob.GetAsync($"/api/simulations/jobs/{jobId}/result/blobs/grid.mask")).ExpectAsync(HttpStatusCode.NotFound);
        await (await bob.PostAsync($"/api/simulations/jobs/{jobId}/cancel", null)).ExpectAsync(HttpStatusCode.NotFound);
        await (await bob.PostAsJsonAsync("/api/simulations", SimulationHelpers.RunBody(roomId, ["Geometric"]))).ExpectAsync(HttpStatusCode.NotFound);
        var list = await (await bob.GetAsync($"/api/simulations?roomId={roomId}")).ExpectAsync(HttpStatusCode.OK);
        Assert.Empty(list!.AsArray());
    }

    [Fact]
    public async Task Deleting_a_room_removes_its_jobs_and_blobs()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var roomId = await client.CreateRoomAsync();
        var jobId = (await client.StartAsync(roomId, "Geometric"))[0];
        await client.WaitForAsync(jobId, "Succeeded");
        var folder = Path.Combine(factory.BlobRoot, "results", jobId);
        Assert.True(Directory.Exists(folder));

        await (await client.DeleteAsync($"/api/rooms/{roomId}")).ExpectAsync(HttpStatusCode.NoContent);

        Assert.False(Directory.Exists(folder));
        await (await client.GetAsync($"/api/simulations/jobs/{jobId}")).ExpectAsync(HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData("""{ "roomId": "00000000-0000-0000-0000-000000000000", "versionNo": 1, "methods": [], "preset": "Draft" }""")]
    [InlineData("""{ "roomId": "00000000-0000-0000-0000-000000000000", "versionNo": 1, "methods": ["Wave"], "preset": "Ultra" }""")]
    [InlineData("""{ "roomId": "00000000-0000-0000-0000-000000000000", "versionNo": 1, "methods": ["Wave"], "preset": "Draft", "overrides": { "rayCount": 0 } }""")]
    public async Task Malformed_run_requests_are_400(string json)
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var response = await client.PostAsync("/api/simulations", new StringContent(json, System.Text.Encoding.UTF8, "application/json"));
        await response.ExpectAsync(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task SignalR_pushes_status_and_completion_events()
    {
        var (client, userId) = await factory.CreateUserClientAsync();
        var roomId = await client.CreateRoomAsync();

        var statuses = new List<string>();
        var completed = new TaskCompletionSource<JsonNode>(TaskCreationOptions.RunContinuationsAsynchronously);
        await using var hub = new HubConnectionBuilder()
            .WithUrl(new Uri(factory.Server.BaseAddress, "/hubs/simulations"), o =>
            {
                o.HttpMessageHandlerFactory = _ => factory.Server.CreateHandler();
                o.Transports = HttpTransportType.LongPolling; // the in-memory test server has no real sockets
                o.Headers.Add(TestAuthHandler.Header, userId.ToString());
            })
            .Build();
        hub.On<JsonNode>("jobStatus", e => { lock (statuses) statuses.Add(e["status"]!.GetValue<string>()); });
        hub.On<JsonNode>("jobCompleted", e => completed.TrySetResult(e));
        await hub.StartAsync();

        var jobId = (await client.StartAsync(roomId, "Geometric"))[0];
        var done = await completed.Task.WaitAsync(TimeSpan.FromSeconds(15));

        Assert.Equal(jobId, done["jobId"]!.GetValue<string>());
        Assert.Equal("Geometric", done["method"]!.GetValue<string>()); // enums travel as strings
        lock (statuses)
        {
            Assert.Equal("Queued", statuses[0]);
            Assert.Contains("Succeeded", statuses);
        }
    }

    [Fact]
    public async Task Jobs_without_a_heartbeat_are_marked_failed()
    {
        var (client, userId) = await factory.CreateUserClientAsync();
        var roomId = Guid.Parse(await client.CreateRoomAsync());
        var jobId = Guid.CreateVersion7();
        var longAgo = DateTimeOffset.UtcNow.AddHours(-1);

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AcousticsDbContext>();
        var version = await db.RoomVersions.SingleAsync(v => v.RoomId == roomId);
        db.SimulationRuns.Add(new SimulationRun
        {
            Id = Guid.CreateVersion7(), RoomVersionId = version.Id, OwnerId = userId, Preset = SimulationPreset.Draft,
            Settings = new Domain.Simulation.SimulationSettings(SimulationPreset.Draft, 1, 1, 1, 700, 0.5, 1.2,
                new Domain.Simulation.AnimationSettings(1, 0.01, 32, 10)),
            CreatedAt = longAgo,
            Jobs = [new SimulationJob
            {
                Id = jobId, Method = SimulationMethod.Wave, Status = JobStatus.Running, Stage = "time stepping",
                WorkerId = "crashed-worker", CreatedAt = longAgo, StartedAt = longAgo, HeartbeatAt = longAgo,
            }],
        });
        await db.SaveChangesAsync();

        var stale = await scope.ServiceProvider.GetRequiredService<IJobQueue>()
            .FailStaleAsync(DateTimeOffset.UtcNow.AddMinutes(-2), DateTimeOffset.UtcNow, CancellationToken.None);

        Assert.Contains(stale, s => s.JobId == jobId);
        var job = await client.WaitForAsync(jobId.ToString(), "Failed");
        Assert.Equal(JobQueue.StaleError, job["error"]!.GetValue<string>());
    }
}

[Collection(LimitedApiCollection.Name)]
public sealed class SimulationLimitTests(LimitedApiFactory factory)
{
    [Fact]
    public async Task Limits_endpoint_returns_the_configured_limits()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var limits = await (await client.GetAsync("/api/simulations/limits")).ExpectAsync(HttpStatusCode.OK);

        Assert.True(limits!["enabled"]!.GetValue<bool>());
        Assert.Equal(1, limits["maxActiveJobsPerUser"]!.GetValue<int>());
        Assert.Equal(60_000_000, limits["maxFdtdCells"]!.GetValue<long>());
    }

    [Fact]
    public async Task Too_many_active_jobs_is_429()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var running = (await client.StartAsync(await client.CreateRoomAsync(TestSolver.Block), "Geometric"))[0];
        try
        {
            var problem = await (await client.PostAsJsonAsync("/api/simulations",
                SimulationHelpers.RunBody(await client.CreateRoomAsync(), ["Geometric"]))).ExpectAsync(HttpStatusCode.TooManyRequests);
            Assert.Equal("limit.active_jobs", problem!["code"]!.GetValue<string>());
        }
        finally
        {
            await client.CancelAsync(running);
        }
        await client.WaitForAsync(running, "Cancelled");
    }

    [Fact]
    public async Task A_run_over_a_size_limit_is_422_and_the_estimate_says_so()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var body = SimulationHelpers.RunBody(await client.CreateRoomAsync(), ["Geometric"], new { rayCount = 2_000_000 });

        var estimate = await (await client.PostAsJsonAsync("/api/simulations/estimate", body)).ExpectAsync(HttpStatusCode.OK);
        Assert.False(estimate!["geometric"]!["withinLimits"]!.GetValue<bool>());
        var warnings = estimate["warnings"]!.AsArray().Select(w => w!.GetValue<string>()).ToList();
        Assert.DoesNotContain("Limits disabled (Development)", warnings);
        Assert.Contains("2,000,000 rays requested; the limit is 1,000,000.", warnings);

        var problem = await (await client.PostAsJsonAsync("/api/simulations", body)).ExpectAsync(HttpStatusCode.UnprocessableEntity);
        Assert.Equal("limit.ray_count", problem!["code"]!.GetValue<string>());
    }
}
