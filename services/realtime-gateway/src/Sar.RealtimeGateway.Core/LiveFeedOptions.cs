namespace Sar.RealtimeGateway.Core;

/// <summary>Tuning of the live feed. The defaults are the contract values (ICD-002 section 5.1).</summary>
public sealed record LiveFeedOptions
{
    /// <summary>At most one <c>participant.positions.v1</c> message per incident per window (500 ms; validated in S2-21, ICD2-OP-1).</summary>
    public TimeSpan PositionBatchWindow { get; init; } = TimeSpan.FromMilliseconds(500);
}
