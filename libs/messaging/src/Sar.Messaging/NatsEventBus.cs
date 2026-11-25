using System.Diagnostics;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NATS.Client.Core;
using NATS.Client.JetStream;
using NATS.Client.JetStream.Models;
using NATS.Net;

namespace Sar.Messaging;

/// <summary>
/// NATS JetStream adapter of <see cref="IEventBus"/> (ADR-0003). The only code that uses the NATS client.
/// The connection reconnects by itself; while the server is down, <see cref="PublishAsync"/> throws and the
/// transactional outbox retries (NFR-803).
/// </summary>
public sealed partial class NatsEventBus : IEventBus, IAsyncDisposable
{
    private const string MsgIdHeader = "Nats-Msg-Id";
    private const string TraceParentHeader = "traceparent";

    private readonly NatsConnection _connection;
    private readonly INatsJSContext _js;
    private readonly ILogger<NatsEventBus> _logger;

    public NatsEventBus(IOptions<MessagingOptions> options, ILogger<NatsEventBus> logger)
    {
        ArgumentNullException.ThrowIfNull(options);
        _logger = logger;
        _connection = new NatsConnection(new NatsOpts { Url = options.Value.Url!, Name = "sar" });
        _js = _connection.CreateJetStreamContext();
    }

    public async Task EnsureStreamsAsync(IEnumerable<StreamDefinition> streams, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(streams);
        foreach (var stream in streams)
        {
            var config = new StreamConfig(stream.Name, [stream.Subjects])
            {
                MaxAge = stream.MaxAge,
                DuplicateWindow = stream.DuplicateWindow,
                Retention = StreamConfigRetention.Limits,
                Storage = StreamConfigStorage.File,
            };
            await _js.CreateOrUpdateStreamAsync(config, cancellationToken).ConfigureAwait(false);
        }
    }

    public async Task PublishAsync(EventEnvelope envelope, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(envelope);
        var subject = EventSubjects.For(envelope);
        var body = JsonSerializer.SerializeToUtf8Bytes(envelope, EventEnvelope.Json);
        var headers = new NatsHeaders { [MsgIdHeader] = envelope.Id.ToString("D") };
        if (Activity.Current?.Id is { } traceParent)
        {
            headers[TraceParentHeader] = traceParent;
        }

        var ack = await _js.PublishAsync(subject, body, headers: headers, opts: new NatsJSPubOpts { MsgId = envelope.Id.ToString("D") }, cancellationToken: cancellationToken)
            .ConfigureAwait(false);
        if (ack.Duplicate)
        {
            // The event is already in the stream (a retry after a crash between publish and mark-sent): success.
            return;
        }

        ack.EnsureSuccess();
    }

    public async Task ConsumeAsync(
        EventConsumerOptions options,
        Func<EventEnvelope, CancellationToken, ValueTask> handler,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(options);
        ArgumentNullException.ThrowIfNull(handler);

        var consumer = await _js.CreateOrUpdateConsumerAsync(
            options.Stream,
            new ConsumerConfig(options.Durable)
            {
                AckPolicy = ConsumerConfigAckPolicy.Explicit,
                DeliverPolicy = ConsumerConfigDeliverPolicy.All,
                FilterSubjects = [.. options.FilterSubjects],
                AckWait = options.AckWait,
                MaxDeliver = options.MaxDeliver,
            },
            cancellationToken).ConfigureAwait(false);

        await foreach (var message in consumer.ConsumeAsync<byte[]>(cancellationToken: cancellationToken).ConfigureAwait(false))
        {
            EventEnvelope envelope;
            try
            {
                envelope = JsonSerializer.Deserialize<EventEnvelope>(message.Data ?? [], EventEnvelope.Json)
                    ?? throw new JsonException("Empty event body.");
            }
            catch (JsonException error)
            {
                // A malformed event can never succeed: acknowledge it so it does not block the consumer.
                LogMalformed(error, options.Durable, message.Subject);
                await message.AckTerminateAsync(cancellationToken: cancellationToken).ConfigureAwait(false);
                continue;
            }

            try
            {
                await handler(envelope, cancellationToken).ConfigureAwait(false);
                await message.AckAsync(cancellationToken: cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception error)
            {
                LogHandlerFailed(error, options.Durable, envelope.Type, envelope.Id);
                await message.NakAsync(delay: options.RetryDelay, cancellationToken: cancellationToken).ConfigureAwait(false);
            }
        }
    }

    public ValueTask DisposeAsync() => _connection.DisposeAsync();

    [LoggerMessage(Level = LogLevel.Error, Message = "Consumer {Durable} dropped a malformed event on {Subject}")]
    private partial void LogMalformed(Exception error, string durable, string subject);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Consumer {Durable} failed on {EventType} {EventId}; it will be redelivered")]
    private partial void LogHandlerFailed(Exception error, string durable, string eventType, Guid eventId);
}
