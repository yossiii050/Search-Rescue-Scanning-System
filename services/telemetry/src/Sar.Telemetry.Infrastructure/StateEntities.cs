namespace Sar.Telemetry.Infrastructure;

/// <summary>
/// Live state of a participation: communication status, flags, and the latest accepted position (by device time). It is the source of the
/// telemetry snapshot and is updated in the same transaction as the reports it comes from.
/// </summary>
internal sealed class ParticipantStateRow
{
    public Guid ParticipationId { get; set; }

    public Guid IncidentId { get; set; }

    /// <summary>Server receive time of the latest data; null until the first data arrived (FR-511 AC 5).</summary>
    public DateTimeOffset? LastDataReceivedAt { get; set; }

    public string CommStatus { get; set; } = "ok";

    /// <summary>A Battery critical event was received and no later report shows a recovered battery: silence is then probably a depleted battery (FR-511 AC 3).</summary>
    public bool BatteryCriticalActive { get; set; }

    /// <summary>The device time of the newest Battery critical event: only a report after it can show a recovery (reports buffered before it are uploaded later).</summary>
    public DateTimeOffset? BatteryCriticalDeviceTime { get; set; }

    public bool ClockSkewActive { get; set; }

    public double? ClockSkewSeconds { get; set; }

    /// <summary>The source whose clock is skewed (the flag belongs to the source, ICD-003 section 3.3).</summary>
    public string? ClockSkewSourceId { get; set; }

    public string? PositionSourceType { get; set; }

    public DateTimeOffset? PositionDeviceTime { get; set; }

    public DateTimeOffset? PositionReceivedAt { get; set; }

    public double? PositionLat { get; set; }

    public double? PositionLon { get; set; }

    public double? PositionAccuracyM { get; set; }

    public double? PositionAltitudeM { get; set; }

    public string? PositionAltitudeReference { get; set; }

    public double? PositionSpeedMps { get; set; }

    public double? PositionHeadingDeg { get; set; }

    public double? PositionBatteryPct { get; set; }

    public bool PositionLowAccuracy { get; set; }
}

/// <summary>Highest sequence of the telemetry stream per incident (ICD-002 section 1).</summary>
internal sealed class TelemetrySequenceRow
{
    public Guid IncidentId { get; set; }

    public long LastSeq { get; set; }
}
