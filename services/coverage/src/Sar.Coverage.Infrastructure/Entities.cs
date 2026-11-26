using Sar.Contracts;

namespace Sar.Coverage.Infrastructure;

/// <summary>Read model of an incident, built from <c>sar.operations.incident-updated.v1</c> (ICD-004 section 2.2).</summary>
internal sealed class IncidentRow
{
    public Guid Id { get; set; }

    public string Mode { get; set; } = string.Empty;

    public string State { get; set; } = string.Empty;

    /// <summary>The projection origin (ADR-0018 rule 1): the primary reference point when this service first learned of the incident. It never changes.</summary>
    public double OriginLat { get; set; }

    public double OriginLon { get; set; }

    /// <summary>The latest reference point: the center of a circular search area.</summary>
    public double ReferenceLat { get; set; }

    public double ReferenceLon { get; set; }

    /// <summary>The search area shape code (for example <c>circle</c>) and its radius.</summary>
    public string SearchAreaShapeType { get; set; } = string.Empty;

    public double? SearchRadiusM { get; set; }

    /// <summary>All coverage settings versions in ascending <c>EffectiveFrom</c> order (FR-612).</summary>
    public List<CoverageSettingsEntry> SettingsHistory { get; set; } = [];

    public DateTimeOffset OpenedAt { get; set; }

    public DateTimeOffset? ClosedAt { get; set; }

    public long Version { get; set; }
}

/// <summary>Read model of a participation, built from <c>sar.operations.participation-upserted.v1</c> (ICD-004 section 2.3).</summary>
internal sealed class ParticipationRow
{
    public Guid Id { get; set; }

    public Guid IncidentId { get; set; }

    public Guid? TeamId { get; set; }

    public Guid? TaskId { get; set; }

    public bool IsSimulated { get; set; }

    public string State { get; set; } = string.Empty;

    /// <summary>Periods in which collection counts as coverage (FR-515).</summary>
    public List<CollectionWindow> CollectionWindows { get; set; } = [];

    public DateTimeOffset? EndedAt { get; set; }

    public long Version { get; set; }
}

/// <summary>The track working copy: one accepted report (ADR-0018 rule 2). Idempotent by <c>(SourceId, Seq)</c>.</summary>
internal sealed class TrackPointRow
{
    public string SourceId { get; set; } = string.Empty;

    public long Seq { get; set; }

    public Guid ParticipationId { get; set; }

    public Guid IncidentId { get; set; }

    public string SourceType { get; set; } = string.Empty;

    public DateTimeOffset DeviceTime { get; set; }

    public DateTimeOffset ReceivedAt { get; set; }

    public double Lat { get; set; }

    public double Lon { get; set; }

    public double HorizontalAccuracyM { get; set; }

    public bool LowAccuracy { get; set; }
}

/// <summary>A time bucket of a participation whose items must be recomputed (ADR-0018 rule 8); cleared by the processing cycle (S3-06).</summary>
internal sealed class DirtyBucketRow
{
    public Guid ParticipationId { get; set; }

    public DateTimeOffset BucketStart { get; set; }

    public Guid IncidentId { get; set; }

    public DateTimeOffset MarkedAt { get; set; }
}

/// <summary>Event ids already applied (idempotency by event id, ADR-0003 rule 3).</summary>
internal sealed class ProcessedEventRow
{
    public Guid EventId { get; set; }

    public DateTimeOffset ProcessedAt { get; set; }
}

/// <summary>Identity of this database. The consumer names contain it, so a new (empty) database replays the streams.</summary>
internal sealed class InstanceRow
{
    public int Id { get; set; }

    public Guid InstanceId { get; set; }
}
