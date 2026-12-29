using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Sar.Messaging.Outbox;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;

namespace Sar.Operations.Alerts;

/// <summary>Registration of the Alerts module (its public surface is <c>Sar.Operations.Alerts.Contracts</c>).</summary>
public static class AlertsModule
{
    public static IServiceCollection AddAlertsModule(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddDbContext<AlertsDbContext>(OperationsDatabase.Configure(AlertsDbContext.Schema));
        services.AddOptions<AlertsOptions>().BindConfiguration(AlertsOptions.Section)
            .Validate(o => !string.IsNullOrWhiteSpace(o.TeamLeaderBundle), $"Configuration '{AlertsOptions.Section}:{nameof(AlertsOptions.TeamLeaderBundle)}' is required.")
            .ValidateOnStart();
        services.AddSingleton<IAlertCatalog, AlertCatalog>();
        services.AddScoped<AlertEngineFactory>();
        services.AddScoped<AlertService>();
        services.AddScoped<IAlertService>(sp => sp.GetRequiredService<AlertService>());
        services.AddScoped<IAlertSnapshotSource>(sp => sp.GetRequiredService<AlertService>());
        services.AddScoped<AlertsApi>();
        services.AddScoped<IAlerts>(sp => sp.GetRequiredService<AlertsApi>());
        services.AddScoped<IIncidentCloseHook>(sp => sp.GetRequiredService<AlertsApi>());
        services.AddScoped<BroadcastService>();
        services.AddScoped<IBroadcastService>(sp => sp.GetRequiredService<BroadcastService>());
        services.AddScoped<IBroadcastSnapshotSource>(sp => sp.GetRequiredService<BroadcastService>());
        services.AddScoped<IIncidentEndSearchHook, BroadcastEndSearchHook>();
        services.AddScoped<IIncidentDisconnectHook, DownlinkDisconnectHook>();
        services.AddScoped<IDownlink, DownlinkApi>();
        services.AddScoped<TelemetryAlertsProcessor>();
        services.AddHostedService<TelemetryAlertsConsumer>();
        services.AddSingleton<IDatabaseMigration, AlertsMigration>();
        services.AddOutboxRelay<AlertsDbContext>();
        return services;
    }

    private sealed class AlertsMigration : IDatabaseMigration
    {
        public int Order => 60;

        public async Task MigrateAsync(IServiceProvider services, CancellationToken cancellationToken)
        {
            var context = services.GetRequiredService<AlertsDbContext>();
            await context.Database.MigrateAsync(cancellationToken).ConfigureAwait(false);
        }
    }
}
