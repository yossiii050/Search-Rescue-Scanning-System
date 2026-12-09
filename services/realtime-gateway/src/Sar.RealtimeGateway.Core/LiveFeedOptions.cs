namespace Sar.RealtimeGateway.Core;

/// <summary>Tuning of the live feed. The defaults are the contract values (ICD-002 section 5.1).</summary>
public sealed record LiveFeedOptions
{
    /// <summary>At most one <c>participant.positions.v1</c> message per incident per window (500 ms; validated in S2-21, ICD2-OP-1).</summary>
    public TimeSpan PositionBatchWindow { get; init; } = TimeSpan.FromMilliseconds(500);

    /// <summary>
    /// How long an event after a skipped sequence waits for the missing events before the gap is declared (S9-01, OQ-161): a producer that
    /// publishes one stream through several outbox relays (250 ms poll each) delivers out of order. Zero declares every gap at once.
    /// </summary>
    public TimeSpan ReorderWindow { get; init; } = TimeSpan.FromSeconds(2);
}
