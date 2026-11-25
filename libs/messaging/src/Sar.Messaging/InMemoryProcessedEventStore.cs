using System.Collections.Concurrent;

namespace Sar.Messaging;

/// <summary>Process-local store for tests and for consumers whose effect is itself idempotent. Lost on restart.</summary>
public sealed class InMemoryProcessedEventStore : IProcessedEventStore
{
    private readonly ConcurrentDictionary<Guid, byte> _seen = new();

    public ValueTask<bool> TryMarkProcessedAsync(Guid eventId, CancellationToken cancellationToken) =>
        ValueTask.FromResult(_seen.TryAdd(eventId, 0));

    public ValueTask UnmarkAsync(Guid eventId, CancellationToken cancellationToken)
    {
        _seen.TryRemove(eventId, out _);
        return ValueTask.CompletedTask;
    }
}
