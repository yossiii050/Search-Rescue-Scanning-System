using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Sar.Messaging;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Coverage.Infrastructure;

/// <summary>
/// Base of the two bus consumers. A consumer is durable and its name contains the identity of this database: after a restart it resumes after
/// its last acknowledged event, and a new (empty) database gets a new consumer that replays the whole stream, so the read models and the tracks
/// are always rebuildable (ICD-004 section 2.1, ICD-003 section 2). The bus consumer reconnects by itself, so the service starts and serves
/// while NATS is down (NFR-803).
/// </summary>
internal abstract partial class CoverageConsumer(IServiceScopeFactory scopes, IEventBus bus, IOptions<CoverageOptions> coverageOptions, ILogger logger) : BackgroundService
{
    protected abstract string StreamName { get; }

    protected abstract string DurablePrefix { get; }

    protected abstract IReadOnlyList<string> Subjects { get; }

    protected abstract ValueTask HandleAsync(IServiceProvider services, EventEnvelope envelope, CancellationToken cancellationToken);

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
                await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken).ConfigureAwait(false); // the database is not ready yet
            }
        }

        var options = new EventConsumerOptions(StreamName, $"{DurablePrefix}-{instance:N}", Subjects)
        {
            // A database that is unavailable, or a read model that is not ready yet, must not make the stream drop events: many attempts, a short retry.
            MaxDeliver = 500,
            RetryDelay = TimeSpan.FromSeconds(coverageOptions.Value.ConsumerRetryDelaySec),
            // The consumer of a replaced database is deleted by the server when unused; a database that comes back later gets a new consumer
            // that replays the whole stream, which is safe because every handler is idempotent.
            InactiveThreshold = TimeSpan.FromDays(7),
        };

        await bus.ConsumeAsync(options, Dispatch, stoppingToken).ConfigureAwait(false);
    }

    private async ValueTask Dispatch(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        await HandleAsync(scope.ServiceProvider, envelope, cancellationToken).ConfigureAwait(false);
    }

    private async Task<Guid> InstanceAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<CoverageDbContext>();
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO instance (id, instance_id) VALUES (1, {Guid.NewGuid()}) ON CONFLICT (id) DO NOTHING", cancellationToken).ConfigureAwait(false);
        return await db.Instance.AsNoTracking().Select(i => i.InstanceId).SingleAsync(cancellationToken).ConfigureAwait(false);
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The coverage database is not ready; retrying")]
    private static partial void LogDatabaseNotReady(ILogger logger, Exception error);
}

/// <summary>Keeps the incident and participation read models current from the <c>OPERATIONS</c> stream.</summary>
internal sealed class OperationsConsumer(IServiceScopeFactory scopes, IEventBus bus, IOptions<CoverageOptions> options, ILogger<OperationsConsumer> logger) : CoverageConsumer(scopes, bus, options, logger)
{
    public const string DurableName = "coverage-operations";

    protected override string StreamName => StreamDefinition.Operations.Name;

    protected override string DurablePrefix => DurableName;

    protected override IReadOnlyList<string> Subjects => ["sar.operations.incident-updated.*", "sar.operations.participation-upserted.*", "sar.operations.task-upserted.*"];

    protected override ValueTask HandleAsync(IServiceProvider services, EventEnvelope envelope, CancellationToken cancellationToken) =>
        services.GetRequiredService<OperationsProjector>().ProjectAsync(envelope, cancellationToken);
}

/// <summary>Moves accepted reports of the <c>TELEMETRY</c> stream into the track working copy.</summary>
internal sealed class ReportsConsumer(IServiceScopeFactory scopes, IEventBus bus, IOptions<CoverageOptions> options, ILogger<ReportsConsumer> logger) : CoverageConsumer(scopes, bus, options, logger)
{
    public const string DurableName = "coverage-reports";

    protected override string StreamName => StreamDefinition.Telemetry.Name;

    protected override string DurablePrefix => DurableName;

    protected override IReadOnlyList<string> Subjects => ["sar.telemetry.reports-accepted.*"];

    protected override ValueTask HandleAsync(IServiceProvider services, EventEnvelope envelope, CancellationToken cancellationToken) =>
        services.GetRequiredService<TrackIntake>().HandleAsync(envelope, cancellationToken);
}
