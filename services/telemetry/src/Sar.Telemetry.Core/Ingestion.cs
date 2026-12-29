using System.ComponentModel.DataAnnotations;
using Sar.Contracts;

namespace Sar.Telemetry.Core;

/// <summary>Reason codes of the routine upload (ICD-001 sections 2.5 and 2.6).</summary>
public static class TelemetryReasonCodes
{
    public const string BatchSchemaInvalid = "batch.schema-invalid";
    public const string BatchTooLarge = "batch.too-large";
    public const string ParticipationNotOwned = "participation.not-owned";

    /// <summary>Not in ICD-001 section 2.6 (its codes are examples): the read model does not know the participation (yet). See OQ-018.</summary>
    public const string ParticipationNotFound = "participation.not-found";

    /// <summary>Not in ICD-001 section 2.6: the batch id was used before for another participation. See OQ-019.</summary>
    public const string BatchIdConflict = "batch.id-conflict";

    /// <summary>The priority event id was already used for another participation (ICD-001 section 3.3).</summary>
    public const string EventIdConflict = "event.id-conflict";

    /// <summary>A priority event body that violates the schema (ICD-001 section 3).</summary>
    public const string EventSchemaInvalid = "event.schema-invalid";

    /// <summary>The acknowledged sequence is beyond the contiguous messages held (ICD-001 section 4.3).</summary>
    public const string DownlinkAckInvalid = "downlink.ack-invalid";

    public const string ReportOutsideCollectionWindow = "report.outside-collection-window";
    public const string ReportAfterParticipationEnd = "report.after-participation-end";
    public const string ReportAfterIncidentClose = "report.after-incident-close";
    public const string ReportInvalidCoordinates = "report.invalid-coordinates";
    public const string ReportFutureTime = "report.future-time";
}

/// <summary>Configuration section <c>Sar:Telemetry:Ingestion</c>.</summary>
public sealed class IngestionOptions
{
    public const string Section = "Sar:Telemetry:Ingestion";

    /// <summary>Reports per batch (ICD-001 section 2.1; ICD1-OP-1).</summary>
    [Range(1, 10_000)]
    public int MaxReportsPerBatch { get; set; } = 500;

    /// <summary>
    /// How far a report's device time may lie in the future of the server receive time before the report is rejected (<c>report.future-time</c>),
    /// and the clock-skew threshold of FR-507. A deployment choice: the SRS leaves the value configurable without a default.
    /// </summary>
    [Range(1, 86_400)]
    public double ClockSkewThresholdSec { get; set; } = 60;

    public TimeSpan ClockSkewThreshold => TimeSpan.FromSeconds(ClockSkewThresholdSec);
}

/// <summary>The screening of one report against the server-side rules of ICD-001 section 2.3 (semantic rejection, section 2.5).</summary>
public static class ReportScreening
{
    /// <summary>The reason code that rejects the report, or null when it is accepted.</summary>
    public static string? Screen(
        LocationReport report,
        ParticipationReadModel participation,
        IncidentReadModel? incident,
        DateTimeOffset receivedAt,
        TimeSpan skewThreshold)
    {
        ArgumentNullException.ThrowIfNull(report);
        ArgumentNullException.ThrowIfNull(participation);

        if (!double.IsFinite(report.Lat) || !double.IsFinite(report.Lon) || !double.IsFinite(report.HorizontalAccuracyM)
            || report.Lat is < -90 or > 90 || report.Lon is < -180 or > 180)
        {
            return TelemetryReasonCodes.ReportInvalidCoordinates;
        }

        if (report.DeviceTime > receivedAt + skewThreshold)
        {
            return TelemetryReasonCodes.ReportFutureTime;
        }

        // FR-516: reports after the end of the participation are rejected; buffered reports from before the end are accepted.
        if (participation.EndedAt is { } ended && report.DeviceTime > ended)
        {
            return TelemetryReasonCodes.ReportAfterParticipationEnd;
        }

        // FR-214 AC 4: after the incident closed.
        if (incident?.ClosedAt is { } closed && report.DeviceTime > closed)
        {
            return TelemetryReasonCodes.ReportAfterIncidentClose;
        }

        // FR-515: only while collection was allowed.
        return CollectionWindowRule.IsAccepted(participation.CollectionWindows, participation.EndedAt, report.DeviceTime)
            ? null
            : TelemetryReasonCodes.ReportOutsideCollectionWindow;
    }

    /// <summary>
    /// The collection mode of the downlink (ICD-001 section 4.1): <c>safety</c> while a safety window is open (FR-515), otherwise <c>scanning</c>
    /// while the participant scans, otherwise <c>stop</c>.
    /// </summary>
    public static string CollectionMode(ParticipationReadModel participation)
    {
        ArgumentNullException.ThrowIfNull(participation);
        if (participation.EndedAt is null && participation.CollectionWindows is [.., { To: null, Kind: "safety" }])
        {
            return "safety";
        }

        return string.Equals(participation.State, "scanning", StringComparison.Ordinal) ? "scanning" : "stop";
    }
}

/// <summary>The batch id was already used for another participation (a client bug or a probe): the stored result must not be returned.</summary>
public sealed class BatchIdConflictException(Guid batchId) : Exception($"Batch {batchId} belongs to another participation.")
{
    public Guid BatchId { get; } = batchId;
}

/// <summary>Stores the reports of a batch and returns its result (implemented with the database and the outbox).</summary>
public interface IBatchIngestion
{
    /// <summary>
    /// Persists the accepted reports, the batch result, and the <c>reports-accepted</c> outbox event in one transaction and returns the
    /// result only after the commit (NFR-802). A repeated batch id returns the original result.
    /// </summary>
    Task<BatchResult> IngestAsync(LocationBatch batch, ParticipationReadModel participation, IncidentReadModel? incident, IncidentTelemetrySettings settings, CancellationToken cancellationToken);
}

/// <summary>The C2 telemetry snapshot (ICD-002 section 4).</summary>
public interface ITelemetrySnapshot
{
    /// <summary>Null when the incident is unknown to <c>telemetry</c>.</summary>
    Task<TelemetrySnapshot?> GetAsync(Guid incidentId, CancellationToken cancellationToken);
}

/// <summary>A priority event (ICD-001 section 3) as read from a schema-valid body; the type-specific <paramref name="Payload"/> is kept as sent.</summary>
public sealed record PriorityEventInput(
    Guid EventId,
    Guid ParticipationId,
    string SourceId,
    string SourceType,
    DateTimeOffset DeviceTime,
    PriorityPosition? Position,
    double? BatteryPct,
    string Type,
    System.Text.Json.JsonElement? Payload);

/// <summary>The priority channel of the field (ICD-001 section 3, FR-508): persisted before <c>202</c>, idempotent by event id.</summary>
public interface IPriorityIngestion
{
    /// <summary>
    /// Persists the event and its <c>priority-event-received</c> outbox event in one transaction (NFR-802). A repeated event id returns the
    /// original response (NFR-303); an id used for another participation throws <see cref="EventIdConflictException"/>.
    /// </summary>
    Task<PriorityEventResult> IngestAsync(PriorityEventInput input, ParticipationReadModel participation, IncidentTelemetrySettings settings, CancellationToken cancellationToken);
}

/// <summary>The event id was already used for another participation.</summary>
public sealed class EventIdConflictException(Guid eventId) : Exception($"Event {eventId} belongs to another participation.")
{
    public Guid EventId { get; } = eventId;
}

/// <summary>The acknowledged sequence is beyond the messages held, or negative.</summary>
public sealed class DownlinkAckException(string message) : Exception(message);

/// <summary>The replicated downlink queues (ADR-0005 rule 5, ICD-001 section 4): the source of truth is <c>operations</c>.</summary>
public interface IDownlinkStore
{
    /// <summary>
    /// The pending messages of the participation after <paramref name="afterSeq"/> (the last acknowledged sequence when null), ascending, and only
    /// the contiguous prefix that is held (ICD-004 section 2.13).
    /// </summary>
    Task<IReadOnlyList<DownlinkMessage>> PendingAsync(Guid participationId, long? afterSeq, CancellationToken cancellationToken);

    /// <summary>Records the acknowledgement and publishes <c>downlink-acknowledged</c> (outbox) when it carries news; the sequence never moves back.</summary>
    Task AcknowledgeAsync(DownlinkAck ack, Guid incidentId, CancellationToken cancellationToken);
}

/// <summary>Builds the <c>Downlink</c> object of batch and pull responses (ICD-001 section 4.1).</summary>
public static class DownlinkResponse
{
    /// <summary>
    /// The downlink with the field settings of the incident (NFR-402), or <paramref name="defaults"/> while <c>telemetry</c> does not know the
    /// incident yet. <c>config</c> is sent in every response (ICD-001 v0.4 section 4.1, OQ-155): the request does not say which version the
    /// device holds, so a lost response, a reinstall, or a pull without <c>afterSeq</c> must still bring it. <c>configVersion</c> is the version of
    /// the incident (0 for the defaults), which changes whenever its settings change.
    /// </summary>
    public static Downlink Create(
        ParticipationReadModel participation,
        IncidentReadModel? incident,
        IncidentTelemetrySettings defaults,
        IReadOnlyList<DownlinkMessage> messages)
    {
        ArgumentNullException.ThrowIfNull(participation);
        ArgumentNullException.ThrowIfNull(defaults);
        ArgumentNullException.ThrowIfNull(messages);
        var settings = incident?.Settings ?? defaults;
        return new Downlink
        {
            Messages = messages,
            Collection = new DownlinkCollection { Mode = ReportScreening.CollectionMode(participation) },
            ConfigVersion = incident?.Version ?? 0,
            Config = new DownlinkConfig
            {
                SamplingIntervalSec = settings.SamplingIntervalSec,
                UploadIntervalSec = settings.UploadIntervalSec,
                LowAccuracyThresholdM = settings.LowAccuracyThresholdM,
                LowBatteryPct = settings.LowBatteryPct,
                CriticalBatteryPct = settings.CriticalBatteryPct,
            },
        };
    }
}
