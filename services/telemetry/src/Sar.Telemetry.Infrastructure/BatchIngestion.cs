using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Telemetry.Core;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Telemetry.Infrastructure;

/// <summary>
/// Persist before acknowledge (NFR-802): the accepted reports, the batch result, and the <c>reports-accepted</c> event (outbox) are committed
/// in one transaction; the caller answers <c>200</c> only after this method returns.
/// </summary>
internal sealed class BatchIngestion(TelemetryDbContext db, IOptions<IngestionOptions> options, TimeProvider time, IDownlinkStore downlink) : IBatchIngestion
{
    public const string EventType = TelemetryEvents.ReportsAcceptedType;

    public async Task<BatchResult> IngestAsync(
        LocationBatch batch,
        ParticipationReadModel participation,
        IncidentReadModel? incident,
        IncidentTelemetrySettings settings,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(batch);
        ArgumentNullException.ThrowIfNull(participation);
        ArgumentNullException.ThrowIfNull(settings);

        // The stored result carries no messages: the pending downlink is read when the response is sent, also for a repeated batch id
        // (ADR-0005 rule 5, ICD-001 section 4.1).
        var result = await IngestOrReplayAsync(batch, participation, incident, settings, cancellationToken).ConfigureAwait(false);
        var pending = await downlink.PendingAsync(participation.ParticipationId, null, cancellationToken).ConfigureAwait(false);
        return result with { Downlink = result.Downlink with { Messages = pending } };
    }

    private async Task<BatchResult> IngestOrReplayAsync(
        LocationBatch batch,
        ParticipationReadModel participation,
        IncidentReadModel? incident,
        IncidentTelemetrySettings settings,
        CancellationToken cancellationToken)
    {
        // A repeated batch id returns the original result (ICD-001 section 2.3 rule 4).
        if (await FindStoredResultAsync(batch.BatchId, participation.ParticipationId, cancellationToken).ConfigureAwait(false) is { } original)
        {
            return original;
        }

        try
        {
            return await IngestOnceAsync(batch, participation, incident, settings, cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            // A concurrent request stored the same batch id or the same (source, seq) first: look again; the second pass sees them.
            db.ChangeTracker.Clear();
            return await FindStoredResultAsync(batch.BatchId, participation.ParticipationId, cancellationToken).ConfigureAwait(false)
                ?? await IngestOnceAsync(batch, participation, incident, settings, cancellationToken).ConfigureAwait(false);
        }
    }

    private async Task<BatchResult?> FindStoredResultAsync(Guid batchId, Guid participationId, CancellationToken cancellationToken)
    {
        var stored = await db.Batches.AsNoTracking().SingleOrDefaultAsync(b => b.BatchId == batchId, cancellationToken).ConfigureAwait(false);
        if (stored is null)
        {
            return null;
        }

        // Another participation's result is never returned: it would leak its counts and downlink, and the client would delete reports that were not stored.
        return stored.ParticipationId == participationId
            ? JsonSerializer.Deserialize<BatchResult>(stored.ResultJson, ContractJson.Options)
            : throw new BatchIdConflictException(batchId);
    }

    private async Task<BatchResult> IngestOnceAsync(
        LocationBatch batch,
        ParticipationReadModel participation,
        IncidentReadModel? incident,
        IncidentTelemetrySettings settings,
        CancellationToken cancellationToken)
    {
        var receivedAt = Truncate(time.GetUtcNow());
        var futureTolerance = options.Value.ClockSkewThreshold;

        // Screening: semantic rejection per report (ICD-001 section 2.5).
        var rejected = new List<RejectedReport>();
        var candidates = new List<LocationReport>();
        foreach (var report in batch.Reports)
        {
            if (ReportScreening.Screen(report, participation, incident, receivedAt, futureTolerance) is { } reason)
            {
                rejected.Add(new RejectedReport { Seq = report.Seq, ReasonCode = reason });
            }
            else
            {
                candidates.Add(report);
            }
        }

        // Deduplication by (sourceId, seq) (FR-506 AC 1): against stored reports and within the batch.
        var seqs = candidates.Select(c => c.Seq).Distinct().ToList();
        var known = (await db.Reports.AsNoTracking()
            .Where(r => r.SourceId == batch.SourceId && seqs.Contains(r.Seq))
            .Select(r => r.Seq)
            .ToListAsync(cancellationToken).ConfigureAwait(false)).ToHashSet();
        var accepted = new List<LocationReport>();
        var duplicates = 0;
        foreach (var report in candidates)
        {
            if (known.Add(report.Seq))
            {
                accepted.Add(report);
            }
            else
            {
                duplicates++;
            }
        }

        var rows = accepted.Select(r => ToRow(r, batch, participation, receivedAt, settings)).ToList();
        var result = new BatchResult
        {
            BatchId = batch.BatchId,
            AcceptedCount = accepted.Count,
            DuplicateCount = duplicates,
            Rejected = rejected.OrderBy(r => r.Seq).ToList(),
            ServerTime = receivedAt,
            Downlink = DownlinkResponse.Create(participation, incident, settings, []),
        };

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);

        // The state row is locked first (the status monitor updates it in the same lock order), then the stream sequence.
        var state = await db.ParticipantStates
            .FromSql($"SELECT * FROM participant_state WHERE participation_id = {participation.ParticipationId} FOR UPDATE")
            .SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (state is null)
        {
            state = new ParticipantStateRow { ParticipationId = participation.ParticipationId, IncidentId = participation.IncidentId, CommStatus = CommStatus.Ok };
            db.ParticipantStates.Add(state);
        }

        db.Reports.AddRange(rows);
        db.Batches.Add(new BatchRow
        {
            BatchId = batch.BatchId,
            ParticipationId = participation.ParticipationId,
            ReceivedAt = receivedAt,
            ResultJson = JsonSerializer.Serialize(result, ContractJson.Options),
        });

        // Events in stream order: positions first, then the status they clear, then the source flag (ICD-002 section 1).
        if (rows.Count > 0)
        {
            var seq = await TelemetrySequence.NextAsync(db, participation.IncidentId, cancellationToken).ConfigureAwait(false);
            db.AddToOutbox(ReportsAcceptedEvent(batch, participation, rows, receivedAt, seq), time);
            ApplyLatestPosition(state, rows, batch);
            ClearBatteryCritical(state, rows, settings);
        }

        if (accepted.Count + duplicates > 0)
        {
            // FR-511 AC 4: arrival of new data clears the status. Duplicates are data too: the device is alive.
            state.LastDataReceivedAt = receivedAt;
            if (!string.Equals(state.CommStatus, CommStatus.Ok, StringComparison.Ordinal))
            {
                var previous = state.CommStatus;
                state.CommStatus = CommStatus.Ok;
                var seq = await TelemetrySequence.NextAsync(db, participation.IncidentId, cancellationToken).ConfigureAwait(false);
                db.AddToOutbox(TelemetryEvents.CommStatusChanged(participation.IncidentId, participation.ParticipationId, CommStatus.Ok, previous, receivedAt, seq, receivedAt), time);
            }
        }

        // FR-507: a source whose clock differs from the server's by more than the threshold is flagged; its reports are still accepted.
        var skew = ClockSkewRule.SkewSeconds(batch.SentAt, receivedAt);
        var skewed = skew > options.Value.ClockSkewThresholdSec;
        if (skewed && !state.ClockSkewActive)
        {
            state.ClockSkewActive = true;
            state.ClockSkewSeconds = skew;
            state.ClockSkewSourceId = batch.SourceId;
            var seq = await TelemetrySequence.NextAsync(db, participation.IncidentId, cancellationToken).ConfigureAwait(false);
            db.AddToOutbox(TelemetryEvents.SourceFlagged(participation.IncidentId, participation.ParticipationId, batch.SourceId, "clock-skew", true, skew, seq, receivedAt), time);
        }
        else if (!skewed && state.ClockSkewActive && string.Equals(state.ClockSkewSourceId, batch.SourceId, StringComparison.Ordinal))
        {
            state.ClockSkewActive = false;
            state.ClockSkewSeconds = null;
            var seq = await TelemetrySequence.NextAsync(db, participation.IncidentId, cancellationToken).ConfigureAwait(false);
            db.AddToOutbox(TelemetryEvents.SourceFlagged(participation.IncidentId, participation.ParticipationId, batch.SourceId, "clock-skew", false, null, seq, receivedAt), time);
            state.ClockSkewSourceId = null;
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        return result;
    }

    /// <summary>A report that shows a recovered battery (or a charging device) ends the Battery critical state (FR-511 AC 3): later silence is not battery depletion.</summary>
    private static void ClearBatteryCritical(ParticipantStateRow state, List<ReportRow> rows, IncidentTelemetrySettings settings)
    {
        var latest = rows.MaxBy(r => r.DeviceTime)!;
        // The event is sent ahead of buffered reports: a report from before it says nothing about a recovery.
        var newer = state.BatteryCriticalDeviceTime is not { } raised || latest.DeviceTime > raised;
        if (state.BatteryCriticalActive && newer && (latest.IsCharging == true || latest.BatteryPct > settings.CriticalBatteryPct))
        {
            state.BatteryCriticalActive = false;
        }
    }

    /// <summary>The latest accepted position by device time (FR-506 AC 2: late reports do not move the participant back).</summary>
    private static void ApplyLatestPosition(ParticipantStateRow state, List<ReportRow> rows, LocationBatch batch)
    {
        var latest = rows.MaxBy(r => r.DeviceTime)!;
        if (state.PositionDeviceTime is { } current && latest.DeviceTime <= current)
        {
            return;
        }

        state.PositionSourceType = batch.SourceType;
        state.PositionDeviceTime = latest.DeviceTime;
        state.PositionReceivedAt = latest.ReceivedAt;
        state.PositionLat = latest.Lat;
        state.PositionLon = latest.Lon;
        state.PositionAccuracyM = latest.HorizontalAccuracyM;
        state.PositionAltitudeM = latest.AltitudeM;
        state.PositionAltitudeReference = latest.AltitudeReference;
        state.PositionSpeedMps = latest.SpeedMps;
        state.PositionHeadingDeg = latest.HeadingDeg;
        state.PositionBatteryPct = latest.BatteryPct;
        state.PositionLowAccuracy = latest.LowAccuracy;
    }

    private static ReportRow ToRow(LocationReport r, LocationBatch batch, ParticipationReadModel participation, DateTimeOffset receivedAt, IncidentTelemetrySettings settings) => new()
    {
        ParticipationId = participation.ParticipationId,
        IncidentId = participation.IncidentId,
        BatchId = batch.BatchId,
        SourceId = batch.SourceId,
        SourceType = batch.SourceType,
        PrecisionClass = batch.PrecisionClass,
        Seq = r.Seq,
        DeviceTime = r.DeviceTime,
        ReceivedAt = receivedAt,
        Lat = r.Lat,
        Lon = r.Lon,
        HorizontalAccuracyM = r.HorizontalAccuracyM,
        AltitudeM = r.AltitudeM,
        AltitudeReference = r.AltitudeReference,
        VerticalAccuracyM = r.VerticalAccuracyM,
        SpeedMps = r.SpeedMps,
        HeadingDeg = r.HeadingDeg,
        BatteryPct = r.BatteryPct,
        IsCharging = r.IsCharging,
        PositionSource = r.PositionSource,
        IsMockLocation = r.IsMockLocation,
        LowAccuracy = r.HorizontalAccuracyM > settings.LowAccuracyThresholdM, // FR-512
    };

    private static EventEnvelope ReportsAcceptedEvent(LocationBatch batch, ParticipationReadModel participation, List<ReportRow> rows, DateTimeOffset receivedAt, long seq) => new()
    {
        Id = Guid.NewGuid(),
        Type = EventType,
        Source = "telemetry",
        Time = receivedAt,
        IncidentId = participation.IncidentId,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(
            new ReportsAcceptedData
            {
                ParticipationId = participation.ParticipationId,
                SourceId = batch.SourceId,
                SourceType = batch.SourceType,
                PrecisionClass = batch.PrecisionClass,
                Reports = [.. rows.Select(r => new AcceptedReport
                {
                    Seq = r.Seq,
                    DeviceTime = r.DeviceTime,
                    Lat = r.Lat,
                    Lon = r.Lon,
                    HorizontalAccuracyM = r.HorizontalAccuracyM,
                    AltitudeM = r.AltitudeM,
                    AltitudeReference = r.AltitudeReference,
                    VerticalAccuracyM = r.VerticalAccuracyM,
                    SpeedMps = r.SpeedMps,
                    HeadingDeg = r.HeadingDeg,
                    BatteryPct = r.BatteryPct,
                    IsCharging = r.IsCharging,
                    PositionSource = r.PositionSource,
                    IsMockLocation = r.IsMockLocation,
                    ReceivedAt = r.ReceivedAt,
                    LowAccuracy = r.LowAccuracy,
                })],
            },
            ContractJson.Options),
    };

    private static DateTimeOffset Truncate(DateTimeOffset value) =>
        new(value.UtcTicks - (value.UtcTicks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
}
