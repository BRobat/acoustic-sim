using Acoustics.Domain;
using Acoustics.Infrastructure.Persistence;
using Acoustics.Solvers;
using Acoustics.Infrastructure.Persistence.Entities;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Testcontainers.PostgreSql;

namespace Acoustics.Api.Tests.Infrastructure;

/// <summary>
/// Boots the real API in memory against a throwaway Postgres container.
/// Shared by all tests in the "Api" collection (one container per test run).
/// </summary>
public class ApiFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    public const string GoogleClientId = "test-client-id.apps.googleusercontent.com";

    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:17").Build();

    public Task InitializeAsync() => _postgres.StartAsync();

    /// <summary>Result blobs of this test run go to a throwaway folder.</summary>
    public string BlobRoot { get; } = Path.Combine(Path.GetTempPath(), "acoustics-tests", Guid.NewGuid().ToString("N"));

    public new async Task DisposeAsync()
    {
        await base.DisposeAsync();
        await _postgres.DisposeAsync();
        if (Directory.Exists(BlobRoot)) Directory.Delete(BlobRoot, recursive: true);
    }

    /// <summary>Extra settings for a derived factory (e.g. limits switched on).</summary>
    protected virtual void ConfigureSettings(IWebHostBuilder builder) { }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development"); // applies migrations at startup
        builder.UseSetting("ConnectionStrings:Default", _postgres.GetConnectionString());
        builder.UseSetting("Authentication:Google:ClientId", GoogleClientId); // dummy client; Google is never called
        builder.UseSetting("Authentication:Google:ClientSecret", "test-secret");
        builder.UseSetting("Blob:Root", BlobRoot);
        builder.UseSetting("Worker:PollIntervalMs", "50");
        builder.UseSetting("Worker:WaveBackend", "Cpu");
        // Small animations keep the result blobs tiny.
        builder.UseSetting("Animation:MaxSeconds", "0.01");
        builder.UseSetting("Animation:RayPaths", "10");
        builder.UseSetting("Animation:MaxSliceResolution", "32");
        ConfigureSettings(builder);

        builder.ConfigureTestServices(services =>
        {
            // Who the caller is comes from the X-Test-User header instead of the Google cookie.
            // Challenges still go to the real cookie scheme, so its "401 instead of redirect" is tested too.
            services.AddAuthentication()
                .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>(TestAuthHandler.SchemeName, null);
            services.PostConfigure<AuthenticationOptions>(o => o.DefaultAuthenticateScheme = TestAuthHandler.SchemeName);

            // Keyed services: the last registration for a key wins, so these replace the 3–5 s fake solvers.
            services.AddKeyedSingleton<ISolver>(SimulationMethod.Geometric, new TestSolver(SimulationMethod.Geometric));
            services.AddKeyedSingleton<ISolver>(SimulationMethod.Wave, new TestSolver(SimulationMethod.Wave));
        });
    }

    /// <summary>Inserts a fresh user and returns an HttpClient signed in as them, with a valid X-XSRF-TOKEN header.</summary>
    public async Task<(HttpClient Client, Guid UserId)> CreateUserClientAsync()
    {
        var id = Guid.NewGuid();
        await using (var scope = Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AcousticsDbContext>();
            db.Users.Add(new User
            {
                Id = id,
                GoogleSubject = $"test-{id}",
                Email = $"{id:N}@example.test",
                DisplayName = "Test User",
                CreatedAt = DateTimeOffset.UtcNow,
            });
            await db.SaveChangesAsync();
        }

        var client = CreateClient();
        client.DefaultRequestHeaders.Add(TestAuthHandler.Header, id.ToString());
        client.DefaultRequestHeaders.Add("X-XSRF-TOKEN", await GetXsrfTokenAsync(client));
        return (client, id);
    }

    /// <summary>
    /// Does what Angular does: any GET returns an XSRF-TOKEN cookie, whose value must be echoed in the header.
    /// (The HttpOnly half of the pair stays in the client's cookie jar automatically.)
    /// </summary>
    public static async Task<string> GetXsrfTokenAsync(HttpClient client)
    {
        using var response = await client.GetAsync("/auth/me");
        var cookie = response.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith("XSRF-TOKEN=", StringComparison.Ordinal));
        return Uri.UnescapeDataString(cookie["XSRF-TOKEN=".Length..cookie.IndexOf(';')]);
    }
}

[CollectionDefinition(Name)]
public sealed class ApiCollection : ICollectionFixture<ApiFactory>
{
    public const string Name = "Api";
}

/// <summary>The same app with production-like limits (spec §6.7): at most 1 active job per user.</summary>
public sealed class LimitedApiFactory : ApiFactory
{
    protected override void ConfigureSettings(IWebHostBuilder builder)
    {
        builder.UseSetting("Limits:Enabled", "true");
        builder.UseSetting("Limits:MaxActiveJobsPerUser", "1");
    }
}

[CollectionDefinition(Name)]
public sealed class LimitedApiCollection : ICollectionFixture<LimitedApiFactory>
{
    public const string Name = "LimitedApi";
}
