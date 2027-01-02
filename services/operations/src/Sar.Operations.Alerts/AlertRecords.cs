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

    /// <summary>Texts added after the event (FR-806 AC 3) as JSON; not used for <c>subject-found</c>, whose texts are on <see cref="ReportTextRecord"/>.</summary>
    public string? AddedTextsJson { get; set; }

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

    /// <summary>Texts added after the event (FR-806 AC 3) as JSON; Sensitive like <see cref="Text"/>.</summary>
    public string? AddedTextsJson { get; set; }
}

/// <summary>A text that arrived before the event it adds to (a redelivery can reorder them); it joins the alert when that is raised.</summary>
internal sealed class PendingTextRecord
{
    /// <summary>The <c>priority-event-details</c> event.</summary>
    public Guid EventId { get; set; }

    public Guid IncidentId { get; set; }

    public Guid ParticipationId { get; set; }

    public Guid SourceEventId { get; set; }

    public string Text { get; set; } = string.Empty;

    public DateTimeOffset At { get; set; }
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

/// <summary>A message in a participation's downlink queue (ADR-0025 rule 12). <see cref="MessageJson"/> is the whole <c>DownlinkMessage</c> as served (ICD-001 section 4.2).</summary>
internal sealed class DownlinkMessageRecord
{
    public Guid MessageId { get; set; }

    public Guid IncidentId { get; set; }

    public Guid ParticipationId { get; set; }

    public long RecipientSeq { get; set; }

    public string Type { get; set; } = string.Empty;

    public bool RequiresAck { get; set; }

    public string MessageJson { get; set; } = "{}";

    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>Set from <c>throughSeq</c> of <c>downlink-acknowledged</c> only, never from a send (FR-509 AC 3).</summary>
    public DateTimeOffset? DeliveredAt { get; set; }

    /// <summary>Set from <c>userAcknowledgedMessageIds</c> only.</summary>
    public DateTimeOffset? AcknowledgedAt { get; set; }

    public Guid? BroadcastId { get; set; }
}

/// <summary>The last <c>recipientSeq</c> given to a participation; its row lock serializes writers, so the sequence is contiguous (ADR-0025 rule 12).</summary>
internal sealed class DownlinkCounterRecord
{
    public Guid ParticipationId { get; set; }

    public long LastSeq { get; set; }
}

/// <summary>A critical broadcast (ICD-004 section 1.19). Its recipients are the queued messages with this <c>BroadcastId</c>.</summary>
internal sealed class BroadcastRecord
{
    public Guid Id { get; set; }

    public Guid IncidentId { get; set; }

    public string ScopeKind { get; set; } = string.Empty;

    public Guid? TeamId { get; set; }

    public string? TemplateCode { get; set; }

    public string Text { get; set; } = string.Empty;

    public DateTimeOffset CreatedAt { get; set; }

    public string CreatedBy { get; set; } = string.Empty;

    public Guid? RequestId { get; set; }

    public long Version { get; set; }
}
