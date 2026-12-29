using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Sar.Hosting;
using Sar.Messaging;
using Sar.Messaging.Outbox;

namespace Sar.Coverage.Infrastructure;

public static class CoverageInfrastructure
{
    /// <summary>Registers the database, the projectors, the two consumers, and the readiness check (database only, not NATS: NFR-803).</summary>
    public static IServiceCollection AddCoverageInfrastructure(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddSingleton(TimeProvider.System);
        services.AddValidatedOptions<CoverageDatabaseOptions>(CoverageDatabaseOptions.Section);
        services.AddValidatedOptions<CoverageOptions>(CoverageOptions.Section);
        services.AddDbContext<CoverageDbContext>((sp, options) =>
            options.UseNpgsql(sp.GetRequiredService<IOptions<CoverageDatabaseOptions>>().Value.ConnectionString));
        services.AddScoped<OperationsProjector>();
        services.AddScoped<TrackIntake>();
        services.AddSingleton<AggregateRegistry>();
        services.AddScoped<CoverageCycle>();
        services.AddScoped<CoverageSnapshotService>();
        services.AddScoped<TracksService>();
        services.AddScoped<OwnCoverageService>();
        services.AddHostedService<CycleWorker>();
        services.AddOutboxRelay<CoverageDbContext>();
        services.AddSingleton<DatabaseMigrator>();
        services.AddHostedService<MigrateOnStartupService>();
        services.AddHostedService<StreamBootstrap>();
        services.AddHostedService<OperationsConsumer>();
        services.AddHostedService<ReportsConsumer>();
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
        await scope.ServiceProvider.GetRequiredService<CoverageDbContext>().Database.MigrateAsync(cancellationToken).ConfigureAwait(false);
    }
}

internal sealed class MigrateOnStartupService(DatabaseMigrator migrator, IOptions<CoverageDatabaseOptions> options) : IHostedService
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

/// <summary>Creates the streams this service reads and publishes; retries until NATS answers (NFR-803).</summary>
internal sealed class StreamBootstrap(IEventBus bus) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var delay = TimeSpan.FromSeconds(1);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Telemetry, StreamDefinition.Coverage, StreamDefinition.Identity], stoppingToken).ConfigureAwait(false);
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
            return await scope.ServiceProvider.GetRequiredService<CoverageDbContext>().Database.CanConnectAsync(cancellationToken).ConfigureAwait(false)
                ? HealthCheckResult.Healthy()
                : HealthCheckResult.Unhealthy("database unreachable");
        }
        catch (Exception error)
        {
            return HealthCheckResult.Unhealthy("database unreachable", error);
        }
    }
}
