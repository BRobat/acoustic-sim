using System.Text.Json.Serialization;
using Acoustics.Api.Auth;
using Acoustics.Api.Errors;
using Acoustics.Api.Materials;
using Acoustics.Api.Options;
using Acoustics.Api.Rooms;
using Acoustics.Domain.Validation;
using Acoustics.Infrastructure;
using Acoustics.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authentication;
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

// Until Google sign-in (milestone E): Development signs everyone in as the Dev User; other environments have no login yet.
var auth = builder.Services.AddAuthentication(DevAuthHandler.SchemeName);
if (builder.Environment.IsDevelopment())
    auth.AddScheme<AuthenticationSchemeOptions, DevAuthHandler>(DevAuthHandler.SchemeName, null);
builder.Services.AddAuthorization();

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
    // Development only: bring the schema up to date and make sure the stub user exists.
    // Production runs migrations as a deploy step.
    await using var scope = app.Services.CreateAsyncScope();
    var db = scope.ServiceProvider.GetRequiredService<AcousticsDbContext>();
    await db.Database.MigrateAsync();
    await DevAuthHandler.EnsureDevUserAsync(db, TimeProvider.System, CancellationToken.None);
}

// ───────── Phase 2: request pipeline ─────────
app.UseExceptionHandler();   // exceptions → ProblemDetails (DomainExceptionHandler first)
app.UseStatusCodePages();    // empty 4xx/5xx responses → ProblemDetails JSON
app.UseAuthentication();     // who is calling? → HttpContext.User
app.UseAuthorization();      // enforce RequireAuthorization()

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();        // /openapi/v1.json
}

app.MapHealthChecks("/healthz");
app.MapAuthEndpoints();
app.MapMaterialEndpoints();
app.MapRoomEndpoints();

app.Run();

// Lets the test project reference Program in WebApplicationFactory<Program>.
public partial class Program;
