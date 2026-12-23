using System.Text.Json.Serialization;
using Acoustics.Api.Auth;
using Acoustics.Api.Errors;
using Acoustics.Api.Materials;
using Acoustics.Api.Options;
using Acoustics.Api.Rooms;
using Acoustics.Api.Simulations;
using Acoustics.Api.Worker;
using Acoustics.Domain;
using Acoustics.Domain.Validation;
using Acoustics.Infrastructure;
using Acoustics.Infrastructure.Blobs;
using Acoustics.Infrastructure.Persistence;
using Acoustics.Solvers;
using Acoustics.Solvers.Estimation;
using Acoustics.Solvers.Geometric;
using Acoustics.Solvers.Wave;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

var builder = WebApplication.CreateBuilder(args);

// ───────── Phase 1: register services ─────────
builder.Services.AddProblemDetails();
builder.Services.AddExceptionHandler<DomainExceptionHandler>();
builder.Services.AddOpenApi();
builder.Services.AddValidation(); // checks [Required], [Length]… on request DTOs → 400
builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.Converters.Add(new JsonStringEnumConverter()); // enums as "Cardioid", not 1
    o.SerializerOptions.RespectNullableAnnotations = true;             // null in a non-nullable property → 400
    o.SerializerOptions.RespectRequiredConstructorParameters = true;  // missing record field → 400
});

builder.Services.AddAppOptions(builder.Configuration);
builder.Services.AddInfrastructure();

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<ICurrentUser, CurrentUser>();
builder.Services.AddSingleton(sp => new RoomValidator(new RoomValidationOptions(
    sp.GetRequiredService<IOptions<GeometryOptions>>().Value.MaxFloorAreaM2)));
builder.Services.AddScoped<IMaterialService, MaterialService>();
builder.Services.AddScoped<IRoomService, RoomService>();

// ── Simulations (milestone F) ──
builder.Services.AddScoped<ISimulationService, SimulationService>();
builder.Services.AddSingleton<SolverThroughput>(new SolverThroughput());
builder.Services.AddSingleton<IBlobStore>(sp => new LocalDiskBlobStore(
    // A relative Blob:Root is relative to the project folder (content root), not to wherever `dotnet run` was started.
    Path.Combine(builder.Environment.ContentRootPath, sp.GetRequiredService<IOptions<BlobOptions>>().Value.Root)));
builder.Services.AddSingleton<IJobNotifier, SignalRJobNotifier>();
builder.Services.AddScoped<JobRunner>();
builder.Services.AddHostedService<SimulationWorker>();
builder.Services.AddHostedService<ResultCleanupService>();
// One solver per method, looked up by key.
builder.Services.AddKeyedSingleton<ISolver>(SimulationMethod.Geometric, new GeometricSolver());
builder.Services.AddSingleton(sp => new WaveExecution(
    sp.GetRequiredService<IOptions<WorkerOptions>>().Value.WaveBackend,
    message => sp.GetRequiredService<ILogger<WaveExecution>>().LogInformation("{WaveMessage}", message)));
builder.Services.AddKeyedSingleton<ISolver>(SimulationMethod.Wave, (sp, _) => new WaveSolver(sp.GetRequiredService<WaveExecution>()));

builder.Services.AddSignalR().AddJsonProtocol(o =>
    o.PayloadSerializerOptions.Converters.Add(new JsonStringEnumConverter())); // "Running", not 1

// Cookie encryption keys: kept in the user profile by default; a container must persist them in a volume.
if (builder.Configuration["DataProtection:KeysPath"] is { Length: > 0 } keysPath)
    builder.Services.AddDataProtection().PersistKeysToFileSystem(new DirectoryInfo(keysPath));

builder.Services.AddAppAuthentication(builder.Environment); // cookie + Google sign-in + CSRF (Auth/AuthSetup.cs)

var app = builder.Build();

// ───────── Startup checks ─────────
var limits = app.Services.GetRequiredService<IOptions<LimitsOptions>>().Value;
if (!limits.Enabled && !app.Environment.IsDevelopment())
{
    app.Logger.LogWarning(
        "Limits are DISABLED in environment {Environment}. This should only happen in Development.",
        app.Environment.EnvironmentName);
}

if (app.Environment.IsDevelopment())
{
    // Development only: bring the schema up to date. Production runs migrations as a deploy step.
    await using var scope = app.Services.CreateAsyncScope();
    var db = scope.ServiceProvider.GetRequiredService<AcousticsDbContext>();
    await db.Database.MigrateAsync();
}

// ───────── Phase 2: request pipeline ─────────
app.UseExceptionHandler();   // exceptions → ProblemDetails (DomainExceptionHandler first)
app.UseStatusCodePages();    // empty 4xx/5xx responses → ProblemDetails JSON
app.UseAuthentication();     // who is calling? → HttpContext.User
app.UseAuthorization();      // enforce RequireAuthorization()
app.UseMiddleware<CsrfMiddleware>(); // XSRF-TOKEN cookie on GETs; X-XSRF-TOKEN header required on mutations

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();        // /openapi/v1.json
}

app.MapHealthChecks("/healthz");
app.MapAuthEndpoints();
app.MapMaterialEndpoints();
app.MapRoomEndpoints();
app.MapSimulationEndpoints();
app.MapHub<SimulationHub>("/hubs/simulations");

app.Run();

// Lets the test project reference Program in WebApplicationFactory<Program>.
public partial class Program;
