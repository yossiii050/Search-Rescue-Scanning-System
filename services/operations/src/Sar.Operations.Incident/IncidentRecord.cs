using Sar.Contracts;

namespace Sar.Operations.Incident;

/// <summary>The incident aggregate as stored (table <c>incident.incidents</c>). Mode is immutable (FR-202 AC 2).</summary>
internal sealed class IncidentRecord
{
    public Guid Id { get; set; }

    public string Name { get; set; } = string.Empty;

    public string Mode { get; set; } = string.Empty;

    public string State { get; set; } = string.Empty;

    public double ReferenceLat { get; set; }

    public double ReferenceLon { get; set; }

    /// <summary>The search area is a circle around the reference point (FR-207); other shapes are an extension point.</summary>
    public double SearchRadiusM { get; set; }

    public IncidentTelemetrySettings Settings { get; set; } = null!;

    public DateTimeOffset OpenedAt { get; set; }

    /// <summary>ADR-0015.</summary>
    public long Version { get; set; }
}
