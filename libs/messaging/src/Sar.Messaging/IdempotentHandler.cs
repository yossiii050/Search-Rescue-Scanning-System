namespace Sar.Messaging;

/// <summary>Remembers which event ids a consumer has processed (ADR-0003 rule 3).</summary>
public interface IProcessedEventStore
{
    /// <summary>True when the id was not seen before and is now recorded; false for a duplicate.</summary>
    ValueTask<bool> TryMarkProcessedAsync(Guid eventId, CancellationToken cancellationToken);

    /// <summary>Forgets an id, so a failed handler run is retried instead of skipped.</summary>
    ValueTask UnmarkAsync(Guid eventId, CancellationToken cancellationToken);
}

/// <summary>Idempotent consumer helper: processes each event id once, even when the bus delivers it again.</summary>
public static class IdempotentHandler
{
    /// <summary>
    /// Wraps <paramref name="handler"/>: a duplicate id is skipped. If the handler throws, the id is forgotten and the
    /// exception propagates, so the redelivery is processed. A service that must make "mark" and "effect" atomic
    /// implements <see cref="IProcessedEventStore"/> on its own database and marks in the effect's transaction.
    /// </summary>
    public static Func<EventEnvelope, CancellationToken, ValueTask> Wrap(
        IProcessedEventStore store,
        Func<EventEnvelope, CancellationToken, ValueTask> handler)
    {
        ArgumentNullException.ThrowIfNull(store);
        ArgumentNullException.ThrowIfNull(handler);
        return async (envelope, cancellationToken) =>
        {
            if (!await store.TryMarkProcessedAsync(envelope.Id, cancellationToken).ConfigureAwait(false))
            {
                return;
            }

            try
            {
                await handler(envelope, cancellationToken).ConfigureAwait(false);
            }
            catch
            {
                await store.UnmarkAsync(envelope.Id, CancellationToken.None).ConfigureAwait(false);
                throw;
            }
        };
    }
}
