using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Sar.Hosting;
using Sar.Identity.Application;
using Sar.Messaging;

namespace Sar.Identity.Infrastructure;

/// <summary>Applies the migrations: used by <c>--migrate</c> and at startup when configured.</summary>
public sealed class DatabaseMigrator(IServiceScopeFactory scopes, IOptions<IdentityDatabaseOptions> options)
{
    /// <summary>Append-only tables (FR-115 AC 2, ADR-0023 rule 5): the runtime role may only read and insert.</summary>
    public static readonly IReadOnlyList<string> AppendOnlyTables = ["public.audit_entries", "public.security_events"];

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<IdentityDbContext>();
        await context.Database.MigrateAsync(cancellationToken).ConfigureAwait(false);
        await RuntimeRoleGrants.ApplyAsync(options.Value.MigrationConnectionString ?? options.Value.ConnectionString!, options.Value.RuntimeRole, ["public"], AppendOnlyTables, cancellationToken).ConfigureAwait(false);
    }
}

internal sealed class MigrateOnStartupService(DatabaseMigrator migrator, IOptions<IdentityDatabaseOptions> options) : IHostedService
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

/// <summary>Creates the <c>IDENTITY</c> stream (ICD-005 section 2.1) and retries until NATS answers (NFR-803). Services that consume it create it too, so start order does not matter.</summary>
internal sealed class StreamBootstrap(IEventBus bus) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var delay = TimeSpan.FromSeconds(1);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await bus.EnsureStreamsAsync([StreamDefinition.Identity, StreamDefinition.IdentityContact], stoppingToken).ConfigureAwait(false);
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

/// <summary>Publishes the contact details of the profiles that existed before contact events (ICD-005 section 2.4), once; it retries until the database answers.</summary>
internal sealed partial class ContactBackfillJob(IServiceScopeFactory scopes, ILogger<ContactBackfillJob> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var delay = TimeSpan.FromSeconds(1);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var published = await scope.ServiceProvider.GetRequiredService<IProfileStore>().PublishContactsOnceAsync(stoppingToken).ConfigureAwait(false);
                Published(logger, published);
                return;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception error)
            {
                Waiting(logger, error, delay);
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

    // Counts only: a phone number is never written to a log (NFR-702).
    [LoggerMessage(EventId = 5201, Level = LogLevel.Information, Message = "Contact details published for {Count} existing profiles")]
    private static partial void Published(ILogger logger, int count);

    [LoggerMessage(EventId = 5202, Level = LogLevel.Warning, Message = "Contact details not published yet, retrying in {Delay}")]
    private static partial void Waiting(ILogger logger, Exception exception, TimeSpan delay);
}

/// <summary>Seeds the initial System Administrator (FR-104). Keycloak or the database may start after the service, so it retries with backoff until the step succeeds.</summary>
internal sealed partial class InitialAdministratorJob(IServiceScopeFactory scopes, TimeProvider time, ILogger<InitialAdministratorJob> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var delay = TimeSpan.FromSeconds(1);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<InitialAdministratorService>().EnsureAsync(stoppingToken).ConfigureAwait(false);
                return;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception error)
            {
                LogRetry(error, delay);
                try
                {
                    await Task.Delay(delay, time, stoppingToken).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    return;
                }

                delay = TimeSpan.FromSeconds(Math.Min(delay.TotalSeconds * 2, 30));
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The initial administrator could not be seeded yet; retrying in {Delay}")]
    private partial void LogRetry(Exception error, TimeSpan delay);
}

/// <summary>Runs <see cref="ReconciliationService"/> every <see cref="ReconciliationOptions.Interval"/> (ADR-0019 rule 3). A failed run is logged and tried again at the next interval.</summary>
internal sealed partial class ReconciliationJob(IServiceScopeFactory scopes, IOptions<ReconciliationOptions> options, TimeProvider time, ILogger<ReconciliationJob> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested && options.Value.Enabled)
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<ReconciliationService>().RunAsync(stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception error)
            {
                LogFailed(error);
            }

            try
            {
                await Task.Delay(options.Value.Interval, time, stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The reconciliation run failed; it is tried again at the next interval")]
    private partial void LogFailed(Exception error);
}

/// <summary>Pulls the Keycloak login events into the security event log every <see cref="SecurityEventOptions.Interval"/> (ADR-0019 rule 10). A failed pull is logged and repeated at the next interval.</summary>
internal sealed partial class SecurityEventJob(IServiceScopeFactory scopes, IOptions<SecurityEventOptions> options, TimeProvider time, ILogger<SecurityEventJob> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested && options.Value.Enabled)
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<SecurityEventPuller>().RunAsync(stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception error)
            {
                LogFailed(error);
            }

            try
            {
                await Task.Delay(options.Value.Interval, time, stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The security event pull failed; it is tried again at the next interval")]
    private partial void LogFailed(Exception error);
}
