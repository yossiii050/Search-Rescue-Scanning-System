using System.ComponentModel.DataAnnotations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Options;
using Sar.Authorization.Identity;
using Sar.Hosting;
using Sar.Identity.Application;
using Sar.Messaging.Outbox;

namespace Sar.Identity.Infrastructure;

/// <summary>Configuration section <c>Sar:Identity:Database</c>.</summary>
public sealed class IdentityDatabaseOptions
{
    public const string Section = "Sar:Identity:Database";

    /// <summary>PostgreSQL connection string of the <c>identity</c> database (own database, ADR-0002 rule 1).</summary>
    [Required]
    public string? ConnectionString { get; set; }

    /// <summary>Owner connection used only by <c>--migrate</c> (ADR-0023). When absent, <see cref="ConnectionString"/> is used for the migration too.</summary>
    public string? MigrationConnectionString { get; set; }

    /// <summary>Runtime role (ADR-0023) that receives its grants after the migrations; absent or not existing means no grants (tests, a database without roles).</summary>
    public string? RuntimeRole { get; set; }

    /// <summary>Apply migrations when the service starts (development and tests). Deployments run <c>--migrate</c> instead.</summary>
    public bool MigrateOnStartup { get; set; }
}

public static class IdentityInfrastructure
{
    /// <summary>
    /// Registers the database, the Keycloak admin client, the profile store, the outbox relay, the background jobs, and the readiness check
    /// (database only: the service starts while NATS or Keycloak are down, NFR-803).
    /// </summary>
    public static IServiceCollection AddIdentityInfrastructure(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddIdentityApplication();
        services.AddValidatedOptions<IdentityDatabaseOptions>(IdentityDatabaseOptions.Section);
        services.AddValidatedOptions<KeycloakOptions>(KeycloakOptions.Section);
        services.AddDbContext<IdentityDbContext>((sp, options) =>
            options.UseNpgsql(sp.GetRequiredService<IOptions<IdentityDatabaseOptions>>().Value.ConnectionString));
        services.AddScoped<IProfileStore, ProfileStore>();
        services.AddScoped<IAdministrationStore, AdministrationStore>();
        services.AddScoped<IAdministrationQueries, AdministrationQueries>();
        services.AddScoped<ISecurityEventStore, SecurityEventStore>();
        services.AddSingleton<IAppointmentLookup, NoAppointments>();

        // The authorization library reads the profiles of this service directly instead of the IDENTITY stream (ICD-005 section 3).
        services.Replace(ServiceDescriptor.Singleton<IIdentityStore, ProfileIdentityStore>());

        services.AddSingleton<KeycloakTokenCache>();
        services.AddHttpClient<IKeycloakAdmin, KeycloakAdminClient>();
        services.AddOutboxRelay<IdentityDbContext>();
        services.AddSingleton<DatabaseMigrator>();
        services.AddHostedService<MigrateOnStartupService>();
        services.AddHostedService<StreamBootstrap>();
        services.AddHostedService<ContactBackfillJob>();
        services.AddHostedService<InitialAdministratorJob>();
        services.AddHostedService<ReconciliationJob>();
        services.AddHostedService<SecurityEventJob>();
        services.AddHealthChecks().AddCheck<DatabaseHealthCheck>("database", tags: [HealthEndpointExtensions.ReadyTag]);
        return services;
    }
}

internal sealed class DatabaseHealthCheck(IServiceScopeFactory scopes) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken = default)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            return await scope.ServiceProvider.GetRequiredService<IdentityDbContext>().Database.CanConnectAsync(cancellationToken).ConfigureAwait(false)
                ? HealthCheckResult.Healthy()
                : HealthCheckResult.Unhealthy("database unreachable");
        }
        catch (Exception error)
        {
            return HealthCheckResult.Unhealthy("database unreachable", error);
        }
    }
}
