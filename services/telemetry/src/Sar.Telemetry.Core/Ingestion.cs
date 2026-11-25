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

    /// <summary>The collection mode of the downlink (ICD-001 section 4.1): <c>scanning</c> while the participant scans, otherwise <c>stop</c> (safety tracking arrives with the demobilizing states).</summary>
    public static string CollectionMode(ParticipationReadModel participation)
    {
        ArgumentNullException.ThrowIfNull(participation);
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
