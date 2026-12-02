namespace Acoustics.Api.Options;

public static class OptionsRegistration
{
    /// <summary>
    /// Binds each config section to its typed class and validates it at startup,
    /// so a wrong value fails fast instead of on the first request that uses it.
    /// </summary>
    public static IServiceCollection AddAppOptions(this IServiceCollection services, IConfiguration config)
    {
        services.AddValidatedOptions<LimitsOptions>(config, LimitsOptions.Section);
        services.AddValidatedOptions<WorkerOptions>(config, WorkerOptions.Section);
        services.AddValidatedOptions<BlobOptions>(config, BlobOptions.Section);
        services.AddValidatedOptions<AnimationOptions>(config, AnimationOptions.Section);
        services.AddValidatedOptions<GeometryOptions>(config, GeometryOptions.Section);
        services.AddValidatedOptions<GoogleAuthOptions>(config, GoogleAuthOptions.Section);
        return services;
    }

    private static void AddValidatedOptions<T>(this IServiceCollection services, IConfiguration config, string section)
        where T : class =>
        services.AddOptions<T>()
            .Bind(config.GetSection(section))
            .ValidateDataAnnotations()
            .ValidateOnStart();
}
