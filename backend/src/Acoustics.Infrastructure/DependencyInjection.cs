using Acoustics.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Acoustics.Infrastructure;

public static class DependencyInjection
{
    /// <summary>
    /// Registers everything Infrastructure provides (DbContext, health checks; later the blob store and queue).
    /// Like an Angular <c>provideXxx()</c> function that bundles several providers.
    /// </summary>
    public static IServiceCollection AddInfrastructure(this IServiceCollection services)
    {
        // The connection string is read when the DbContext is first created (not at registration time),
        // so tests can override "ConnectionStrings:Default" after Program.cs has run.
        services.AddDbContext<AcousticsDbContext>((sp, o) =>
        {
            var connectionString = sp.GetRequiredService<IConfiguration>().GetConnectionString("Default")
                ?? throw new InvalidOperationException("Connection string 'ConnectionStrings:Default' is missing.");
            o.UseNpgsql(connectionString).UseSnakeCaseNamingConvention();
        });

        services.AddHealthChecks().AddDbContextCheck<AcousticsDbContext>("database");

        return services;
    }
}
