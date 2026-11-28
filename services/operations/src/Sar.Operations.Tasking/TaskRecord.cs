namespace Sar.Operations.Tasking;

/// <summary>The task aggregate as stored (table <c>tasking.tasks</c>, ADR-0024 rule 1).</summary>
internal sealed class TaskRecord
{
    public Guid Id { get; set; }

    public Guid IncidentId { get; set; }

    /// <summary>Client idempotency key of the creation request.</summary>
    public Guid RequestId { get; set; }

    public string Name { get; set; } = string.Empty;

    public string Type { get; set; } = string.Empty;

    /// <summary>The GeoJSON geometry as sent (Polygon, LineString, Point), or null.</summary>
    public string? GeometryJson { get; set; }

    public double SweepWidthM { get; set; }

    public string? Instructions { get; set; }

    /// <summary>FR-407 state code; derived from the assignments after each change, except the explicit close and suspend (ADR-0024 rule 11).</summary>
    public string State { get; set; } = string.Empty;

    public bool ExtendsBeyondSearchArea { get; set; }

    public string? QueueReason { get; set; }

    public DateTimeOffset? QueueSince { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    public string CreatedBy { get; set; } = string.Empty;

    public DateTimeOffset? ClosedAt { get; set; }

    public DateTimeOffset? SuspendedAt { get; set; }

    public string? SuspendReason { get; set; }

    public string ChangedBy { get; set; } = string.Empty;

    public DateTimeOffset ChangedAt { get; set; }

    public long Version { get; set; }
}
