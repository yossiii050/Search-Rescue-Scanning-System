namespace Sar.Messaging;

/// <summary>Where and how a consumer reads (durable: it resumes from its last acknowledged event after a restart).</summary>
/// <param name="Stream">JetStream stream name, for example <c>TELEMETRY</c>.</param>
/// <param name="Durable">Durable consumer name, unique per consuming component, for example <c>coverage-reports</c>.</param>
/// <param name="FilterSubjects">Subjects within the stream, for example <c>sar.telemetry.reports-accepted.*</c>.</param>
public sealed record EventConsumerOptions(string Stream, string Durable, IReadOnlyList<string> FilterSubjects)
{
    /// <summary>Time the handler has before the event is redelivered.</summary>
    public TimeSpan AckWait { get; init; } = TimeSpan.FromSeconds(30);

    /// <summary>Delivery attempts per event before JetStream stops redelivering it.</summary>
    public int MaxDeliver { get; init; } = 10;

    /// <summary>Delay before a failed event is redelivered.</summary>
    public TimeSpan RetryDelay { get; init; } = TimeSpan.FromSeconds(2);

    /// <summary>The server deletes the consumer after this long without a client (null: never). A consumer that is recreated starts from the beginning of the stream.</summary>
    public TimeSpan? InactiveThreshold { get; init; }

    /// <summary>
    /// Start at new events instead of the beginning of the stream, for a consumer that keeps no state and needs no history (the
    /// <c>realtime-gateway</c>, ADR-0005 rule 8: every instance consumes independently and clients recover through snapshots).
    /// Only applies when the consumer is created: an existing consumer keeps its position.
    /// </summary>
    public bool DeliverNewOnly { get; init; }

    /// <summary>
    /// Called each time the consumer has been (re)established, before events are delivered. <c>restart</c> is false for the first start
    /// and true afterwards (the connection dropped or the server restarted), when events may have been missed.
    /// </summary>
    public Func<bool, CancellationToken, ValueTask>? OnStarted { get; init; }
}

/// <summary>
/// The only way services publish and consume bus events (ADR-0003 rule 1). NATS-specific code lives in
/// <c>NatsEventBus</c>; no other code references the NATS client (architecture test).
/// </summary>
public interface IEventBus
{
    /// <summary>
    /// Publishes to JetStream and returns after the server acknowledged the event. The event <c>id</c> is the
    /// <c>Nats-Msg-Id</c>, so publishing the same event twice stores it once (within the stream's duplicate window).
    /// Throws when the bus is unreachable: the outbox relay retries (S2-06, NFR-803).
    /// </summary>
    Task PublishAsync(EventEnvelope envelope, CancellationToken cancellationToken = default);

    /// <summary>Creates or updates the streams. Idempotent; call at startup of the producing and consuming services.</summary>
    Task EnsureStreamsAsync(IEnumerable<StreamDefinition> streams, CancellationToken cancellationToken = default);

    /// <summary>
    /// Delivers events to <paramref name="handler"/> until cancelled. An event is acknowledged after the handler
    /// returns; if it throws, the event is redelivered after <see cref="EventConsumerOptions.RetryDelay"/>.
    /// Delivery is at-least-once: handlers are idempotent (see <see cref="IdempotentHandler"/>).
    /// </summary>
    Task ConsumeAsync(
        EventConsumerOptions options,
        Func<EventEnvelope, CancellationToken, ValueTask> handler,
        CancellationToken cancellationToken);
}
