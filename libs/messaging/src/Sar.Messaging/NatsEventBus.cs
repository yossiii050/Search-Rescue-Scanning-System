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
    /// <summary>Longest wait before a stopped consumer starts again: consumers resume well within 30 s of the bus returning (NFR-801).</summary>
    public static readonly TimeSpan MaxConsumerRestartBackoff = TimeSpan.FromSeconds(10);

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
                MaxMsgsPerSubject = stream.MaxMessagesPerSubject == 0 ? -1 : stream.MaxMessagesPerSubject,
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

        // The consumer heals itself: when NATS is down, the stream does not exist yet, or the connection drops,
        // it waits and starts again (NFR-801, NFR-803). Unacknowledged events are redelivered by JetStream.
        var backoff = TimeSpan.Zero;
        var started = false;
        while (!cancellationToken.IsCancellationRequested)
        {
            try
            {
                await ConsumeOnceAsync(
                    options,
                    handler,
                    async () =>
                    {
                        backoff = TimeSpan.Zero;
                        if (options.OnStarted is { } onStarted)
                        {
                            await onStarted(started, cancellationToken).ConfigureAwait(false);
                        }

                        started = true;
                    },
                    cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception error)
            {
                backoff = backoff == TimeSpan.Zero ? TimeSpan.FromSeconds(1) : TimeSpan.FromTicks(Math.Min(backoff.Ticks * 2, MaxConsumerRestartBackoff.Ticks));
                LogConsumerFailed(error, options.Durable, backoff);
                await Task.Delay(backoff, cancellationToken).ConfigureAwait(false);
            }
        }
    }

    private async Task ConsumeOnceAsync(
        EventConsumerOptions options,
        Func<EventEnvelope, CancellationToken, ValueTask> handler,
        Func<ValueTask> started,
        CancellationToken cancellationToken)
    {
        var consumer = await _js.CreateOrUpdateConsumerAsync(
            options.Stream,
            new ConsumerConfig(options.Durable)
            {
                AckPolicy = ConsumerConfigAckPolicy.Explicit,
                DeliverPolicy = options.DeliverNewOnly ? ConsumerConfigDeliverPolicy.New : ConsumerConfigDeliverPolicy.All,
                FilterSubjects = [.. options.FilterSubjects],
                AckWait = options.AckWait,
                MaxDeliver = options.MaxDeliver,
                InactiveThreshold = options.InactiveThreshold ?? TimeSpan.Zero,
            },
            cancellationToken).ConfigureAwait(false);
        await started().ConfigureAwait(false);

        await foreach (var message in consumer.ConsumeAsync<byte[]>(cancellationToken: cancellationToken).ConfigureAwait(false))
        {
            if (!TryParse(message.Data, out var envelope))
            {
                // A malformed event can never succeed: terminate it so it is not redelivered and does not block the consumer.
                LogMalformed(options.Durable, message.Subject);
                await BestEffortAsync(async () => await message.AckTerminateAsync(cancellationToken: cancellationToken).ConfigureAwait(false), cancellationToken).ConfigureAwait(false);
                continue;
            }

            bool handled;
            try
            {
                await handler(envelope, cancellationToken).ConfigureAwait(false);
                handled = true;
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception error)
            {
                LogHandlerFailed(error, options.Durable, envelope.Type, envelope.Id);
                handled = false;
            }

            // Ack and nak are best effort: if they fail (connection blip), JetStream redelivers after AckWait.
            await BestEffortAsync(
                async () =>
                {
                    if (handled)
                    {
                        await message.AckAsync(cancellationToken: cancellationToken).ConfigureAwait(false);
                    }
                    else
                    {
                        await message.NakAsync(delay: options.RetryDelay, cancellationToken: cancellationToken).ConfigureAwait(false);
                    }
                },
                cancellationToken).ConfigureAwait(false);
        }
    }

    private static bool TryParse(byte[]? data, out EventEnvelope envelope)
    {
        try
        {
            envelope = JsonSerializer.Deserialize<EventEnvelope>(data ?? [], EventEnvelope.Json) ?? throw new JsonException("Empty event body.");
            if (string.IsNullOrWhiteSpace(envelope.Type) || string.IsNullOrWhiteSpace(envelope.Source))
            {
                throw new JsonException("Event type and source are required.");
            }

            if (envelope.IncidentId == Guid.Empty && !EventSubjects.IsIncidentless(envelope.Type))
            {
                throw new JsonException("The event has no incident id.");
            }

            return true;
        }
        catch (Exception error) when (error is JsonException or FormatException or ArgumentException)
        {
            envelope = null!;
            return false;
        }
    }

    private async Task BestEffortAsync(Func<Task> action, CancellationToken cancellationToken)
    {
        try
        {
            await action().ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception error)
        {
            LogAckFailed(error);
        }
    }

    public ValueTask DisposeAsync() => _connection.DisposeAsync();

    [LoggerMessage(Level = LogLevel.Error, Message = "Consumer {Durable} terminated a malformed event on {Subject}")]
    private partial void LogMalformed(string durable, string subject);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Consumer {Durable} stopped; restarting in {Backoff}")]
    private partial void LogConsumerFailed(Exception error, string durable, TimeSpan backoff);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Acknowledging an event failed; JetStream will redeliver it")]
    private partial void LogAckFailed(Exception error);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Consumer {Durable} failed on {EventType} {EventId}; it will be redelivered")]
    private partial void LogHandlerFailed(Exception error, string durable, string eventType, Guid eventId);
}
