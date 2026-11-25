using System.Text.Json;

namespace Sar.Messaging.Tests;

public sealed class IdempotentHandlerTests
{
    private static EventEnvelope Event(Guid id) => new()
    {
        Id = id,
        Type = "sar.test.ping.v1",
        Source = "tests",
        Time = DateTimeOffset.UtcNow,
        IncidentId = Guid.NewGuid(),
        Data = JsonSerializer.SerializeToElement(new { }),
    };

    [Fact]
    public async Task Duplicate_event_id_is_processed_once()
    {
        var calls = 0;
        var handler = IdempotentHandler.Wrap(new InMemoryProcessedEventStore(), (_, _) =>
        {
            calls++;
            return ValueTask.CompletedTask;
        });
        var id = Guid.NewGuid();

        await handler(Event(id), CancellationToken.None);
        await handler(Event(id), CancellationToken.None);
        await handler(Event(Guid.NewGuid()), CancellationToken.None);

        Assert.Equal(2, calls);
    }

    [Fact]
    public async Task Failed_handler_is_retried_on_redelivery()
    {
        var calls = 0;
        var handler = IdempotentHandler.Wrap(new InMemoryProcessedEventStore(), (_, _) =>
        {
            calls++;
            return calls == 1 ? throw new InvalidOperationException("boom") : ValueTask.CompletedTask;
        });
        var e = Event(Guid.NewGuid());

        await Assert.ThrowsAsync<InvalidOperationException>(async () => await handler(e, CancellationToken.None));
        await handler(e, CancellationToken.None);
        await handler(e, CancellationToken.None);

        Assert.Equal(2, calls);
    }
}
