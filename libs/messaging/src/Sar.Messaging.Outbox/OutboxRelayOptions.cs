namespace Sar.Messaging.Outbox;

public sealed class OutboxRelayOptions
{
    /// <summary>Wait between polls when the outbox is empty.</summary>
    public TimeSpan PollInterval { get; set; } = TimeSpan.FromMilliseconds(250);

    /// <summary>Events published per transaction.</summary>
    public int BatchSize { get; set; } = 100;

    /// <summary>First wait after a failed publish; doubles per consecutive failure up to <see cref="MaxBackoff"/>.</summary>
    public TimeSpan InitialBackoff { get; set; } = TimeSpan.FromSeconds(1);

    public TimeSpan MaxBackoff { get; set; } = TimeSpan.FromSeconds(30);
}
