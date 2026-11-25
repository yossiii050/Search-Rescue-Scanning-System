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
