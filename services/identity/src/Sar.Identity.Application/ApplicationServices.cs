using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Sar.Identity.Application;

public static class ApplicationServices
{
    /// <summary>Registers the use cases of the service and the options of the Application layer (ports are registered by Infrastructure).</summary>
    public static IServiceCollection AddIdentityApplication(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddOptions<InitialAdministratorOptions>().BindConfiguration(InitialAdministratorOptions.Section).ValidateOnStart();
        services.AddSingleton<IValidateOptions<InitialAdministratorOptions>, InitialAdministratorOptionsValidator>();
        services.AddOptions<ReconciliationOptions>().BindConfiguration(ReconciliationOptions.Section).ValidateOnStart();
        services.AddOptions<RolesOptions>().BindConfiguration(RolesOptions.Section);
        services.AddSingleton<UserMapper>();
        services.AddScoped<UserAdministrationService>();
        services.AddScoped<UserLifecycleService>();
        services.AddOptions<SecurityEventOptions>().BindConfiguration(SecurityEventOptions.Section);
        services.AddScoped<SecurityEventPuller>();
        services.AddScoped<ProvisioningService>();
        services.AddScoped<ReconciliationService>();
        services.AddScoped<InitialAdministratorService>();
        return services;
    }
}
