namespace Sar.Operations.Alerts;

/// <summary>Stored alert (ICD-004 section 1.18). The Sensitive report text of a <c>subject-found</c> alert is not here, see <see cref="ReportTextRecord"/>.</summary>
internal sealed class AlertRecord
{
    public Guid Id { get; set; }

    public Guid IncidentId { get; set; }

    public string Type { get; set; } = string.Empty;

    public string Level { get; set; } = string.Empty;

    public string State { get; set; } = string.Empty;

    public DateTimeOffset RaisedAt { get; set; }

    public Guid? ParticipationId { get; set; }

    public Guid? TeamId { get; set; }

    public Guid? TaskId { get; set; }

    public double? PositionLat { get; set; }

    public double? PositionLon { get; set; }

    public double? PositionAccuracyM { get; set; }

    public Guid? SourceEventId { get; set; }

    public string? Text { get; set; }

    public bool HasReportText { get; set; }

    public string DataJson { get; set; } = "{}";

    public string? AcknowledgedBy { get; set; }

    public DateTimeOffset? AcknowledgedAt { get; set; }

    public string? ResolutionCause { get; set; }

    public string? ResolvedBy { get; set; }

    public DateTimeOffset? ResolvedAt { get; set; }

    public string? ResolutionNote { get; set; }

    public string ChangedBy { get; set; } = string.Empty;

    public DateTimeOffset ChangedAt { get; set; }

    public long Version { get; set; }
}

/// <summary>Sensitive report text of a <c>subject-found</c> alert, stored apart from the alert (ICD README rule 6).</summary>
internal sealed class ReportTextRecord
{
    public Guid AlertId { get; set; }

    public string Text { get; set; } = string.Empty;
}

/// <summary>A consumed bus event that was applied (ICD-004 section 2.14: idempotent by event id).</summary>
internal sealed class ProcessedEventRecord
{
    public Guid EventId { get; set; }

    public DateTimeOffset At { get; set; }
}

/// <summary>Access record of a report-text read (ADR-0022): who read which report and when.</summary>
internal sealed class ReportReadRecord
{
    public Guid Id { get; set; }

    public Guid AlertId { get; set; }

    public string Reader { get; set; } = string.Empty;

    public DateTimeOffset At { get; set; }
}
