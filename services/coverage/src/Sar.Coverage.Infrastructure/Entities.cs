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

    /// <summary>Set by an incident-wide disconnect: field devices get no coverage from then on (FR-1008).</summary>
    public DateTimeOffset? DisconnectedAt { get; set; }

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

    /// <summary>The user who owns the participation, who may read its coverage (FR-613); absent for simulated ones.</summary>
    public Guid? UserId { get; set; }

    public string State { get; set; } = string.Empty;

    /// <summary>Periods in which collection counts as coverage (FR-515).</summary>
    public List<CollectionWindow> CollectionWindows { get; set; } = [];

    public DateTimeOffset? EndedAt { get; set; }

    /// <summary>The team and task of the participation over time, effective from the event time (ADR-0024 rule 17, FR-313 AC 2).</summary>
    public List<AttributionEntry> AttributionHistory { get; set; } = [];

    public long Version { get; set; }
}

/// <summary>One change of a participation's team or task (the entry in effect at a time is the latest one at or before it).</summary>
public sealed record AttributionEntry(DateTimeOffset From, Guid? TeamId, Guid? TaskId);

/// <summary>Read model of a task, built from <c>sar.operations.task-upserted.v1</c> (ICD-004 section 2.9, ADR-0024 rule 17).</summary>
internal sealed class TaskRow
{
    public Guid Id { get; set; }

    public Guid IncidentId { get; set; }

    /// <summary>The current area (GeoJSON Polygon, WGS 84), or null for a task without area geometry; such a task has no statistics.</summary>
    public string? GeometryJson { get; set; }

    /// <summary>The sweep width over time, effective from the event time; recorded segments keep the width of their start (FR-410 AC 2).</summary>
    public List<SweepWidthEntry> SweepWidthHistory { get; set; } = [];

    public long Version { get; set; }
}

/// <summary>A task sweep width and the time it took effect.</summary>
public sealed record SweepWidthEntry(DateTimeOffset From, double SweepWidthM);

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

    /// <summary>Incremented on every re-mark. The processing cycle clears a mark only if its generation is unchanged, so a mark set while the cycle ran survives.</summary>
    public long Generation { get; set; }

    /// <summary>Server receive time of the oldest report that marked this bucket since the last cycle: the start of the NFR-105 latency measurement.</summary>
    public DateTimeOffset ReceivedAt { get; set; }
}

/// <summary>A coverage item as stored (ICD-002 section 5.3): the transport form for the snapshot and the local-plane form to rebuild the aggregates.</summary>
internal sealed class ItemRow
{
    public Guid ItemId { get; set; }

    public Guid IncidentId { get; set; }

    public Guid ParticipationId { get; set; }

    public Guid? TeamId { get; set; }

    public Guid? TaskId { get; set; }

    public string SourceType { get; set; } = string.Empty;

    public string Quality { get; set; } = string.Empty;

    public DateTimeOffset BucketStart { get; set; }

    public DateTimeOffset FromTime { get; set; }

    public DateTimeOffset ToTime { get; set; }

    public double SweepWidthM { get; set; }

    /// <summary>GeoJSON Polygon or MultiPolygon in WGS 84, simplified (ADR-0018 rule 15).</summary>
    public string GeometryJson { get; set; } = string.Empty;

    /// <summary>The unsimplified geometry in the incident's local plane (WKB), used to rebuild the aggregates.</summary>
    public byte[] GeometryPlane { get; set; } = [];
}

/// <summary>Per-incident aggregates (ADR-0018 rules 10 to 12): the latest statistics and the gaps.</summary>
internal sealed class AggregateRow
{
    public Guid IncidentId { get; set; }

    public double CoveredPct { get; set; }

    public double LowAccuracySharePct { get; set; }

    /// <summary>Identifies the search area the statistics were computed for; a change makes the cycle recompute them.</summary>
    public string SearchAreaKey { get; set; } = string.Empty;

    /// <summary>The latest published gaps (GeoJSON, WGS 84); null until the first gaps computation or when the search area is fully covered.</summary>
    public string? GapsJson { get; set; }

    public DateTimeOffset? GapsComputedAt { get; set; }

    public DateTimeOffset? GapsPublishedAt { get; set; }

    /// <summary>The coverage changed since the gaps were published; they are published at most every 5 s (ADR-0018 rule 14).</summary>
    public bool GapsDirty { get; set; }

    /// <summary>The search area changed: statistics and gaps are recomputed in the next cycle.</summary>
    public bool NeedsRefresh { get; set; }

    /// <summary>The latest per-task statistics (JSON array of <c>{ taskId, coveredPct, lowAccuracySharePct }</c>, ICD-002 section 5.3); empty when there are none.</summary>
    public string TaskStatsJson { get; set; } = "[]";
}

/// <summary>Highest sequence of the <c>coverage</c> stream per incident (ICD-002 section 1, ICD-003 section 3.8).</summary>
internal sealed class CoverageSequenceRow
{
    public Guid IncidentId { get; set; }

    public long LastSeq { get; set; }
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
