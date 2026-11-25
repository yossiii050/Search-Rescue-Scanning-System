using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Sar.Messaging;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Telemetry.Infrastructure;

/// <summary>
/// Keeps the read model current from the <c>OPERATIONS</c> stream. The consumer is durable and its name contains the identity of this
/// database: after a restart it resumes after its last acknowledged event, and a new (empty) database gets a new consumer that replays
/// the whole stream, so the read model is always rebuildable (ICD-004 section 2.1: retention is long enough to rebuild).
/// The bus consumer reconnects by itself, so the service starts and serves while NATS is down (NFR-803).
/// </summary>
internal sealed class OperationsConsumer(IServiceScopeFactory scopes, IEventBus bus) : BackgroundService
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
            catch (Exception) when (!stoppingToken.IsCancellationRequested)
            {
                await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken).ConfigureAwait(false); // the database is not ready yet
            }
        }

        var options = new EventConsumerOptions(
            StreamDefinition.Operations.Name,
            $"{DurablePrefix}-{instance:N}",
            ["sar.operations.incident-updated.*", "sar.operations.participation-upserted.*"]);

        await bus.ConsumeAsync(options, HandleAsync, stoppingToken).ConfigureAwait(false);
    }

    private async ValueTask HandleAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<OperationsProjector>().ProjectAsync(envelope, cancellationToken).ConfigureAwait(false);
    }

    private async Task<Guid> InstanceAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TelemetryDbContext>();
        await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO instance (id, instance_id) VALUES (1, {Guid.NewGuid()}) ON CONFLICT (id) DO NOTHING", cancellationToken).ConfigureAwait(false);
        return await db.Instance.AsNoTracking().Select(i => i.InstanceId).SingleAsync(cancellationToken).ConfigureAwait(false);
    }
}
