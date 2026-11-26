using Sar.Messaging;
using Sar.RealtimeGateway.Core;

namespace Sar.RealtimeGateway.Api;

/// <summary>
/// Consumes one JetStream stream and feeds the pipeline (ADR-0005 rule 7, 8). Every gateway instance has its own consumer that starts at new
/// events: the gateway keeps no durable state and needs no history, because clients recover through snapshots. Each (re)start of the consumer
/// makes the pipeline ask the subscribed clients to resync, since events published while it was away are lost to this instance.
/// The consumer heals itself, so the service starts and serves while NATS is down (NFR-803).
/// </summary>
internal sealed class BusConsumer(string liveStream, StreamDefinition stream, IReadOnlyList<string> subjects, IEventBus bus, LiveFeedPipeline pipeline, Guid instance) : BackgroundService
{
    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        bus.ConsumeAsync(
            new EventConsumerOptions(stream.Name, $"realtime-gateway-{liveStream}-{instance:N}", subjects)
            {
                DeliverNewOnly = true,
                InactiveThreshold = TimeSpan.FromMinutes(10), // the server removes the consumer of an instance that is gone
                OnStarted = (_, token) => pipeline.OnConsumerStartedAsync(liveStream, token),
            },
            pipeline.HandleAsync,
            stoppingToken);
}
