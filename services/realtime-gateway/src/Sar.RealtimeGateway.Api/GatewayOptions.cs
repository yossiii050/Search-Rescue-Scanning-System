using System.ComponentModel.DataAnnotations;

namespace Sar.RealtimeGateway.Api;

/// <summary>Configuration section <c>Sar:RealtimeGateway</c>.</summary>
public sealed class GatewayOptions
{
    public const string Section = "Sar:RealtimeGateway";

    /// <summary>Position batching window in milliseconds (ICD-002 section 5.1: 500). Lower values are for tests and measurements (S2-21).</summary>
    [Range(10, 5000)]
    public int PositionBatchWindowMs { get; set; } = 500;
}
