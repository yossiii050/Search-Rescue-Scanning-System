using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Sar.Messaging;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Telemetry.Infrastructure;

/// <summary>
/// Keeps the read model current from the <c>OPERATIONS</c> stream. The consumer is durable and its name contains the identity of this
/// database: after a restart it resumes after its last acknowledged event, and a new (empty) database gets a new consumer that replays
/// the whole stream, so the read model is always rebuildable (ICD-004 section 2.1: retention is long enough to rebuild).
/// The bus consumer reconnects by itself, so the service starts and serves while NATS is down (NFR-803).
/// </summary>
internal sealed partial class OperationsConsumer(IServiceScopeFactory scopes, IEventBus bus, ILogger<OperationsConsumer> logger) : BackgroundService
{
    public const string DurablePrefix = "telemetry-operations";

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
                LogDatabaseNotReady(error);
                await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken).ConfigureAwait(false); // the database is not ready yet
            }
        }

        var options = new EventConsumerOptions(
            StreamDefinition.Operations.Name,
            $"{DurablePrefix}-{instance:N}",
            ["sar.operations.incident-updated.*", "sar.operations.participation-upserted.*"])
        {
            // A database that is unavailable for a while must not make the stream drop events: many attempts, a slower retry.
            MaxDeliver = 200,
            RetryDelay = TimeSpan.FromSeconds(5),
            // The consumer of a replaced database is deleted by the server when unused; a database that comes back later gets a new consumer
            // that replays the whole stream, which is safe because the projection is idempotent.
            InactiveThreshold = TimeSpan.FromDays(7),
        };

        await bus.ConsumeAsync(options, HandleAsync, stoppingToken).ConfigureAwait(false);
    }

    private async ValueTask HandleAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<OperationsProjector>().ProjectAsync(envelope, cancellationToken).ConfigureAwait(false);
    }

    private Task<Guid> InstanceAsync(CancellationToken cancellationToken) => InstanceAsync(scopes, cancellationToken);

    /// <summary>The identity of this database (created on first use), shared by the durable consumers of this service.</summary>
    internal static async Task<Guid> InstanceAsync(IServiceScopeFactory scopes, CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TelemetryDbContext>();
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO instance (id, instance_id) VALUES (1, {Guid.NewGuid()}) ON CONFLICT (id) DO NOTHING", cancellationToken).ConfigureAwait(false);
        return await db.Instance.AsNoTracking().Select(i => i.InstanceId).SingleAsync(cancellationToken).ConfigureAwait(false);
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The telemetry database is not ready; retrying")]
    private partial void LogDatabaseNotReady(Exception error);
}

/// <summary>
/// Replicates the downlink queues of <c>operations</c> (<c>sar.operations.downlink-enqueued.*</c>, ICD-004 section 2.13). A durable of its own,
/// so that its replay does not depend on the position of the read-model consumer; like it, named after the database identity.
/// </summary>
internal sealed partial class DownlinkConsumer(IServiceScopeFactory scopes, IEventBus bus, ILogger<DownlinkConsumer> logger) : BackgroundService
{
    public const string DurablePrefix = "telemetry-downlink";

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        Guid instance;
        while (true)
        {
            try
            {
                instance = await OperationsConsumer.InstanceAsync(scopes, stoppingToken).ConfigureAwait(false);
                break;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception error) when (!stoppingToken.IsCancellationRequested)
            {
                LogDatabaseNotReady(error);
                await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken).ConfigureAwait(false);
            }
        }

        var options = new EventConsumerOptions(StreamDefinition.Operations.Name, $"{DurablePrefix}-{instance:N}", ["sar.operations.downlink-enqueued.*"])
        {
            MaxDeliver = 200,
            RetryDelay = TimeSpan.FromSeconds(5),
            InactiveThreshold = TimeSpan.FromDays(7),
        };
        await bus.ConsumeAsync(options, HandleAsync, stoppingToken).ConfigureAwait(false);
    }

    private async ValueTask HandleAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<DownlinkProjector>().ProjectAsync(envelope, cancellationToken).ConfigureAwait(false);
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The telemetry database is not ready; retrying")]
    private partial void LogDatabaseNotReady(Exception error);
}
