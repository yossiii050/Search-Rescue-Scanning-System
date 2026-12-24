using System.ComponentModel.DataAnnotations;

namespace Sar.RealtimeGateway.Api;

/// <summary>Configuration section <c>Sar:RealtimeGateway</c>.</summary>
public sealed class GatewayOptions
{
    public const string Section = "Sar:RealtimeGateway";

    /// <summary>How long <c>subscribeIncident</c> waits for an incident the gateway does not know yet before it answers <c>incident.not-found</c> (milliseconds).</summary>
    [Range(0, 30000)]
    public int IncidentLookupWaitMs { get; set; } = 3000;

    /// <summary>Position batching window in milliseconds (ICD-002 section 5.1: 500). Lower values are for tests and measurements (S2-21).</summary>
    [Range(10, 5000)]
    public int PositionBatchWindowMs { get; set; } = 500;

    /// <summary>How long an event after a skipped stream sequence waits for the missing events before clients are asked to resync (milliseconds, S9-01, OQ-161).</summary>
    [Range(0, 10000)]
    public int ReorderWindowMs { get; set; } = 2000;
}
