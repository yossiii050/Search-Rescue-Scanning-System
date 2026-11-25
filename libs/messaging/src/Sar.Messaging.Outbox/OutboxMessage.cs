namespace Sar.Messaging.Outbox;

/// <summary>One event waiting to be published (ADR-0003 rule 2). Written in the same transaction as the state change.</summary>
public sealed class OutboxMessage
{
    /// <summary>Publish order: the relay publishes in ascending sequence, so events of one aggregate keep their order.</summary>
    public long Seq { get; set; }

    /// <summary>The event id (also the <c>Nats-Msg-Id</c>).</summary>
    public Guid Id { get; set; }

    /// <summary>Aggregate the event belongs to, for diagnostics. Order is global by <see cref="Seq"/>, which preserves it per aggregate.</summary>
    public string AggregateKey { get; set; } = string.Empty;

    /// <summary>The <see cref="EventEnvelope"/> as JSON.</summary>
    public string Payload { get; set; } = string.Empty;

    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>Null until the event is published.</summary>
    public DateTimeOffset? SentAt { get; set; }

    public int Attempts { get; set; }

    public string? LastError { get; set; }
}
