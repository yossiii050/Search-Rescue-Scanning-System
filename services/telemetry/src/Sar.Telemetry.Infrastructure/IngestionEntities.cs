namespace Sar.Telemetry.Infrastructure;

/// <summary>A stored location report, with both device time and server receive time (FR-502 AC 3). Unique on <c>(source_id, seq)</c> (FR-506).</summary>
internal sealed class ReportRow
{
    public long Id { get; set; }

    public Guid ParticipationId { get; set; }

    public Guid IncidentId { get; set; }

    public Guid BatchId { get; set; }

    public string SourceId { get; set; } = string.Empty;

    public string SourceType { get; set; } = string.Empty;

    public string PrecisionClass { get; set; } = string.Empty;

    public long Seq { get; set; }

    public DateTimeOffset DeviceTime { get; set; }

    public DateTimeOffset ReceivedAt { get; set; }

    public double Lat { get; set; }

    public double Lon { get; set; }

    public double HorizontalAccuracyM { get; set; }

    public double? AltitudeM { get; set; }

    public string? AltitudeReference { get; set; }

    public double? VerticalAccuracyM { get; set; }

    public double? SpeedMps { get; set; }

    public double? HeadingDeg { get; set; }

    public double? BatteryPct { get; set; }

    public bool? IsCharging { get; set; }

    public string? PositionSource { get; set; }

    public bool? IsMockLocation { get; set; }

    public bool LowAccuracy { get; set; }
}

/// <summary>A processed batch and its result: a repeated batch id returns the original result (ICD-001 section 2.3 rule 4).</summary>
internal sealed class BatchRow
{
    public Guid BatchId { get; set; }

    public Guid ParticipationId { get; set; }

    public DateTimeOffset ReceivedAt { get; set; }

    public string ResultJson { get; set; } = string.Empty;
}

/// <summary>A stored priority event (ICD-001 section 3): the key is the event id, which makes a repeat return the original response (NFR-303).</summary>
internal sealed class PriorityEventRow
{
    public Guid EventId { get; set; }

    public Guid ParticipationId { get; set; }

    public Guid IncidentId { get; set; }

    public string Type { get; set; } = string.Empty;

    public DateTimeOffset DeviceTime { get; set; }

    public DateTimeOffset ReceivedAt { get; set; }

    /// <summary>The body as sent.</summary>
    public string BodyJson { get; set; } = "{}";
}

/// <summary>One message of the replicated downlink queue, unique on <c>(participation_id, recipient_seq)</c> (ICD-004 section 2.13).</summary>
internal sealed class DownlinkMessageRow
{
    public Guid ParticipationId { get; set; }

    public long RecipientSeq { get; set; }

    public Guid IncidentId { get; set; }

    public Guid MessageId { get; set; }

    public string MessageJson { get; set; } = "{}";

    public DateTimeOffset StoredAt { get; set; }
}

/// <summary>The highest delivery-acknowledged sequence of a participation (used when a pull has no <c>afterSeq</c>, ICD-001 section 4.3).</summary>
internal sealed class DownlinkAckRow
{
    public Guid ParticipationId { get; set; }

    public long ThroughSeq { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }
}
