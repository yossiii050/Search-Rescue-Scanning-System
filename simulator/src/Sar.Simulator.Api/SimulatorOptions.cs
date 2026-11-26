using System.ComponentModel.DataAnnotations;

namespace Sar.Simulator.Api;

/// <summary>Configuration section <c>Sar:Simulator</c>.</summary>
public sealed class SimulatorOptions
{
    public const string Section = "Sar:Simulator";

    /// <summary>Base URL of the <c>operations</c> API (participations).</summary>
    [Required]
    [Url]
    public string? OperationsBaseUrl { get; set; }

    /// <summary>Base URL of the <c>telemetry</c> API (uploads).</summary>
    [Required]
    [Url]
    public string? TelemetryBaseUrl { get; set; }

    /// <summary>
    /// Development principal the simulator acts as (header <c>X-Dev-Principal</c>, D5). Replaced by a client-credentials token in the
    /// identity sprint; leave empty when the services authenticate otherwise.
    /// </summary>
    public string? ServicePrincipal { get; set; }

    [Range(1, 1000)]
    public int MaxSearchersPerRun { get; set; } = 200;

    [Range(1, 100)]
    public int MaxRuns { get; set; } = 10;
}
