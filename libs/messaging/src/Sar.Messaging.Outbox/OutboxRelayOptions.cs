namespace Sar.Messaging.Outbox;

public sealed class OutboxRelayOptions
{
    /// <summary>Wait between polls when the outbox is empty.</summary>
    public TimeSpan PollInterval { get; set; } = TimeSpan.FromMilliseconds(250);

    /// <summary>Events published per transaction.</summary>
    public int BatchSize { get; set; } = 100;

    /// <summary>Longest wait for one publish. A publish that hangs (the server is down and the client is reconnecting) counts as a failure, so the batch does not hold its database connection and row locks for the whole outage.</summary>
    public TimeSpan PublishTimeout { get; set; } = TimeSpan.FromSeconds(5);

    /// <summary>First wait after a failed publish; doubles per consecutive failure up to <see cref="MaxBackoff"/>.</summary>
    public TimeSpan InitialBackoff { get; set; } = TimeSpan.FromSeconds(1);

    /// <summary>Longest wait between retries (+-20 % jitter). Short enough that events flow well within 30 s of the bus returning (NFR-801, NFR-803).</summary>
    public TimeSpan MaxBackoff { get; set; } = TimeSpan.FromSeconds(10);
}
