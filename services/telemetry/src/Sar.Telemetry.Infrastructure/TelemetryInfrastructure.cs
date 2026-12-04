using System.ComponentModel.DataAnnotations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Sar.Hosting;
using Sar.Messaging;
using Sar.Messaging.Outbox;
using Sar.Telemetry.Core;

namespace Sar.Telemetry.Infrastructure;

/// <summary>Configuration section <c>Sar:Telemetry:Database</c>.</summary>
public sealed class TelemetryDatabaseOptions
{
    public const string Section = "Sar:Telemetry:Database";

    /// <summary>PostgreSQL connection string of the <c>telemetry</c> database (own database, ADR-0002 rule 1).</summary>
    [Required]
    public string? ConnectionString { get; set; }

    /// <summary>Apply migrations when the service starts (development and tests). Deployments run <c>--migrate</c> instead.</summary>
    public bool MigrateOnStartup { get; set; }
}

public static class TelemetryInfrastructure
{
    /// <summary>Registers the database, the read model, the projector, the operations consumer, and the readiness check (database only, not NATS: NFR-803).</summary>
    public static IServiceCollection AddTelemetryInfrastructure(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddTelemetryDefaults();
        services.AddValidatedOptions<TelemetryDatabaseOptions>(TelemetryDatabaseOptions.Section);
        services.AddDbContext<TelemetryDbContext>((sp, options) =>
            options.UseNpgsql(sp.GetRequiredService<IOptions<TelemetryDatabaseOptions>>().Value.ConnectionString));
        services.AddScoped<ITelemetryReadModel, EfReadModel>();
        services.AddScoped<OperationsProjector>();
        services.AddScoped<IBatchIngestion, BatchIngestion>();
        services.AddScoped<IPriorityIngestion, PriorityIngestion>();
        services.AddScoped<IDownlinkStore, DownlinkStore>();
        services.AddScoped<DownlinkProjector>();
        services.AddScoped<ITelemetrySnapshot, TelemetrySnapshotService>();
        services.AddScoped<CommStatusEvaluator>();
        services.AddHostedService<CommStatusMonitor>();
        services.AddOutboxRelay<TelemetryDbContext>();
        services.AddSingleton<DatabaseMigrator>();
        services.AddHostedService<MigrateOnStartupService>();
        services.AddHostedService<StreamBootstrap>();
        services.AddHostedService<OperationsConsumer>();
        services.AddHostedService<DownlinkConsumer>();
        services.AddHealthChecks().AddCheck<DatabaseHealthCheck>("database", tags: [HealthEndpointExtensions.ReadyTag]);
        return services;
    }
}

/// <summary>Applies the migrations: used by <c>--migrate</c> and at startup when configured.</summary>
public sealed class DatabaseMigrator(IServiceScopeFactory scopes)
{
    public async Task RunAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<TelemetryDbContext>().Database.MigrateAsync(cancellationToken).ConfigureAwait(false);
    }
}

internal sealed class MigrateOnStartupService(DatabaseMigrator migrator, IOptions<TelemetryDatabaseOptions> options) : IHostedService
{
    public async Task StartAsync(CancellationToken cancellationToken)
    {
        if (!options.Value.MigrateOnStartup)
        {
            return;
        }

        for (var attempt = 1; ; attempt++)
        {
            try
            {
                await migrator.RunAsync(cancellationToken).ConfigureAwait(false);
                return;
            }
            catch (Exception) when (attempt < 10 && !cancellationToken.IsCancellationRequested)
            {
                await Task.Delay(TimeSpan.FromSeconds(3), cancellationToken).ConfigureAwait(false); // the database may start a moment after the service
            }
        }
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}

/// <summary>Creates the streams this service reads; retries until NATS answers (NFR-803).</summary>
internal sealed class StreamBootstrap(IEventBus bus) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var delay = TimeSpan.FromSeconds(1);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Telemetry, StreamDefinition.Identity], stoppingToken).ConfigureAwait(false);
                return;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception)
            {
                try
                {
                    await Task.Delay(delay, stoppingToken).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    return;
                }

                delay = TimeSpan.FromSeconds(Math.Min(delay.TotalSeconds * 2, 30));
            }
        }
    }
}

internal sealed class DatabaseHealthCheck(IServiceScopeFactory scopes) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken = default)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            return await scope.ServiceProvider.GetRequiredService<TelemetryDbContext>().Database.CanConnectAsync(cancellationToken).ConfigureAwait(false)
                ? HealthCheckResult.Healthy()
                : HealthCheckResult.Unhealthy("database unreachable");
        }
        catch (Exception error)
        {
            return HealthCheckResult.Unhealthy("database unreachable", error);
        }
    }
}
