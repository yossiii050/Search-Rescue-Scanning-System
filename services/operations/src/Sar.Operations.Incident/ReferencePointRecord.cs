namespace Sar.Operations.Incident;

/// <summary>A reference point as stored (table <c>incident.reference_points</c>, ICD-004 section 1.9). Exactly one per incident is primary (FR-205).</summary>
internal sealed class ReferencePointRecord
{
    public Guid Id { get; set; }

    public Guid IncidentId { get; set; }

    /// <summary>Client idempotency key of the creation request; absent for the primary point created with the incident.</summary>
    public Guid? RequestId { get; set; }

    public string Type { get; set; } = string.Empty;

    public double Lat { get; set; }

    public double Lon { get; set; }

    public DateTimeOffset? Time { get; set; }

    public string? Source { get; set; }

    public string? Confidence { get; set; }

    public bool IsPrimary { get; set; }

    public DateTimeOffset ChangedAt { get; set; }

    public string? ChangedBy { get; set; }

    /// <summary>ADR-0015, per reference point.</summary>
    public long Version { get; set; }
}
