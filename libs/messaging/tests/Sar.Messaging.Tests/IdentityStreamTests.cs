using System.Collections.Concurrent;
using System.Text.Json;

namespace Sar.Messaging.Tests;

/// <summary>The IDENTITY stream (ICD-005 section 2.1): one message per subject, replayed from the beginning by a new consumer.</summary>
[Collection("nats")]
public sealed class IdentityStreamTests(NatsFixture nats)
{
    private static EventEnvelope UserEvent(string type, Guid user, int version) => new()
    {
        Id = Guid.NewGuid(),
        Type = type,
        Source = "identity",
        Time = DateTimeOffset.UtcNow,
        Data = JsonSerializer.SerializeToElement(new { userId = user, version }),
    };

    [Fact]
    public async Task A_new_consumer_replays_only_the_latest_event_of_each_user()
    {
        await using var bus = nats.CreateBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Identity]);
        var alice = Guid.NewGuid();
        var bob = Guid.NewGuid();
        await bus.PublishAsync(UserEvent("sar.identity.user-provisioned.v1", alice, 1));
        await bus.PublishAsync(UserEvent("sar.identity.user-roles-changed.v1", alice, 2));
        await bus.PublishAsync(UserEvent("sar.identity.user-blocked.v1", alice, 3));
        await bus.PublishAsync(UserEvent("sar.identity.user-provisioned.v1", bob, 1));

        var seen = new ConcurrentDictionary<Guid, int>();
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var options = new EventConsumerOptions("IDENTITY", "replay-" + Guid.NewGuid().ToString("N")[..8], ["sar.identity.>"]);
        var consumer = Task.Run(() => bus.ConsumeAsync(options, (e, _) =>
        {
            seen[e.Data.GetProperty("userId").GetGuid()] = e.Data.GetProperty("version").GetInt32();
            return ValueTask.CompletedTask;
        }, cts.Token));
        while (seen.Count < 2 && !cts.IsCancellationRequested)
        {
            await Task.Delay(50);
        }

        await cts.CancelAsync();
        await Task.WhenAny(consumer);

        Assert.Equal(3, seen[alice]);
        Assert.Equal(1, seen[bob]);
    }

    [Fact]
    public async Task Ensuring_the_stream_again_is_idempotent()
    {
        await using var bus = nats.CreateBus();

        await bus.EnsureStreamsAsync([StreamDefinition.Identity]);
        await bus.EnsureStreamsAsync([StreamDefinition.Identity]);
    }
}
