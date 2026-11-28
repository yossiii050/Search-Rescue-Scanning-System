using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Sar.Hosting;
using Sar.Messaging;
using Sar.Messaging.Outbox;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.SubjectVault.Infrastructure;

public static class VaultInfrastructure
{
    /// <summary>Registers the database, the read-model projector and its consumer, the outbox relay, and the readiness check (database only, not NATS: NFR-803).</summary>
    public static IServiceCollection AddVaultInfrastructure(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddSingleton(TimeProvider.System);
        services.AddValidatedOptions<VaultDatabaseOptions>(VaultDatabaseOptions.Section);
        services.AddOptions<VaultOptions>().BindConfiguration(VaultOptions.Section);
        services.AddDbContext<VaultDbContext>((sp, options) =>
            options.UseNpgsql(sp.GetRequiredService<IOptions<VaultDatabaseOptions>>().Value.ConnectionString));
        services.AddScoped<OperationsProjector>();
        services.AddScoped<SensitiveService>();
        services.AddOutboxRelay<VaultDbContext>();
        services.AddSingleton<DatabaseMigrator>();
        services.AddHostedService<MigrateOnStartupService>();
        services.AddHostedService<StreamBootstrap>();
        services.AddHostedService<OperationsConsumer>();
        services.AddHealthChecks().AddCheck<DatabaseHealthCheck>("database", tags: [HealthEndpointExtensions.ReadyTag]);
        return services;
    }
}

/// <summary>
/// Applies the migrations as the owner role and then grants the runtime role (ADR-0023). Used by <c>--migrate</c> and at startup when configured.
/// The vault has no append-only table yet; the access record of S5-11 adds its table to <see cref="AppendOnlyTables"/>.
/// </summary>
public sealed class DatabaseMigrator(IServiceScopeFactory scopes, IOptions<VaultDatabaseOptions> options)
{
    public static readonly IReadOnlyList<string> AppendOnlyTables = [];

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<VaultDbContext>().Database.MigrateAsync(cancellationToken).ConfigureAwait(false);
        await RuntimeRoleGrants.ApplyAsync(options.Value.MigrationConnectionString ?? options.Value.ConnectionString!, options.Value.RuntimeRole, ["public"], AppendOnlyTables, cancellationToken).ConfigureAwait(false);
    }
}

internal sealed class MigrateOnStartupService(DatabaseMigrator migrator, IOptions<VaultDatabaseOptions> options) : IHostedService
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
                await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Identity, StreamDefinition.SubjectVault], stoppingToken).ConfigureAwait(false);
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

/// <summary>
/// Reads <c>incident-updated</c> and <c>subject-upserted</c> from the <c>OPERATIONS</c> stream into the read model. The consumer is durable and named after
/// the identity of this database: a new, empty database replays the whole stream (ICD-004 section 2.1), so the read model is always rebuildable.
/// </summary>
internal sealed partial class OperationsConsumer(IServiceScopeFactory scopes, IEventBus bus, IOptions<VaultOptions> options, ILogger<OperationsConsumer> logger) : BackgroundService
{
    public const string DurableName = "subject-vault-operations";

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        Guid instance;
        while (true)
        {
            try
            {
                instance = await InstanceAsync(stoppingToken).ConfigureAwait(false);
                break;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception error) when (!stoppingToken.IsCancellationRequested)
            {
                LogDatabaseNotReady(logger, error);
                await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken).ConfigureAwait(false);
            }
        }

        var consumer = new EventConsumerOptions(StreamDefinition.Operations.Name, $"{DurableName}-{instance:N}", ["sar.operations.incident-updated.*", "sar.operations.subject-upserted.*"])
        {
            MaxDeliver = 500,
            RetryDelay = TimeSpan.FromSeconds(options.Value.ConsumerRetryDelaySec),
            InactiveThreshold = TimeSpan.FromDays(7),
        };
        await bus.ConsumeAsync(consumer, DispatchAsync, stoppingToken).ConfigureAwait(false);
    }

    private async ValueTask DispatchAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<OperationsProjector>().ProjectAsync(envelope, cancellationToken).ConfigureAwait(false);
    }

    private async Task<Guid> InstanceAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<VaultDbContext>();
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO instance (id, instance_id) VALUES (1, {Guid.NewGuid()}) ON CONFLICT (id) DO NOTHING", cancellationToken).ConfigureAwait(false);
        return await db.Instance.AsNoTracking().Select(i => i.InstanceId).SingleAsync(cancellationToken).ConfigureAwait(false);
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The subject-vault database is not ready; retrying")]
    private static partial void LogDatabaseNotReady(ILogger logger, Exception error);
}

internal sealed class DatabaseHealthCheck(IServiceScopeFactory scopes) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken = default)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            return await scope.ServiceProvider.GetRequiredService<VaultDbContext>().Database.CanConnectAsync(cancellationToken).ConfigureAwait(false)
                ? HealthCheckResult.Healthy()
                : HealthCheckResult.Unhealthy("database unreachable");
        }
        catch (Exception error)
        {
            return HealthCheckResult.Unhealthy("database unreachable", error);
        }
    }
}
