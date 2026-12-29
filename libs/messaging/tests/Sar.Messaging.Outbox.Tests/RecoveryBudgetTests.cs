namespace Sar.Messaging.Outbox.Tests;

/// <summary>NFR-801: what stopped during a messaging outage flows again within 30 s of the bus returning.</summary>
public sealed class RecoveryBudgetTests
{
    // The rest of the 30 s is for the client to reconnect and for the consumer to deliver to the C2.
    private static readonly TimeSpan RetryShare = TimeSpan.FromSeconds(20);

    [Fact]
    public void The_longest_relay_retry_leaves_room_inside_the_recovery_window()
    {
        var options = new OutboxRelayOptions();

        // Worst case: the bus returns just after the longest wait began (+20 % jitter), and the publish then takes its full timeout.
        var worst = (options.MaxBackoff * 1.2) + options.PublishTimeout;

        Assert.True(worst <= RetryShare, $"the relay can stay silent for {worst.TotalSeconds} s after the bus returns");
    }

    [Fact]
    public void A_stopped_consumer_restarts_inside_the_recovery_window() =>
        Assert.True(NatsEventBus.MaxConsumerRestartBackoff <= RetryShare);
}
