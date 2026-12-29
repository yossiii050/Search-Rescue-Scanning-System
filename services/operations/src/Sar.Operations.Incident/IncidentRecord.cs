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

    /// <summary>Incident type code (FR-203), a catalog code.</summary>
    public string Type { get; set; } = "other";

    /// <summary><c>standard</c> or <c>sensitive</c> (FR-203 AC 2).</summary>
    public string Sensitivity { get; set; } = "standard";

    /// <summary>When the search was ended (FR-211); the incident stays open with <c>subStatus = demobilizing</c>.</summary>
    public DateTimeOffset? SearchEndedAt { get; set; }

    /// <summary>When field access was cut incident-wide (FR-1008); it is never restored.</summary>
    public DateTimeOffset? DisconnectedAt { get; set; }

    /// <summary>When the incident was closed (FR-214); the incident is read-only from then on.</summary>
    public DateTimeOffset? ClosedAt { get; set; }

    /// <summary>Incident outcome code (FR-213), once closed.</summary>
    public string? Outcome { get; set; }

    public string? OutcomeText { get; set; }

    public IncidentTelemetrySettings Settings { get; set; } = null!;

    public DateTimeOffset OpenedAt { get; set; }

    /// <summary>
    /// Coverage settings versions in ascending <c>EffectiveFrom</c> order; append-only (FR-612, ICD-004 section 2.2).
    /// Empty only for incidents stored before this column existed: they read as the deployment defaults at <c>OpenedAt</c>.
    /// </summary>
    public List<CoverageSettingsEntry> CoverageSettingsHistory { get; set; } = [];

    /// <summary>Time of the latest change (for the 409 explanation, ADR-0015 rule 3).</summary>
    public DateTimeOffset ChangedAt { get; set; }

    /// <summary>Who made the latest change; <see langword="null"/> when opened (OQ-017).</summary>
    public string? ChangedBy { get; set; }

    /// <summary>ADR-0015.</summary>
    public long Version { get; set; }
}
