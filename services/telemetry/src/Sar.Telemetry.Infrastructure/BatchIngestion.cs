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
internal sealed class BatchIngestion(TelemetryDbContext db, IOptions<IngestionOptions> options, TimeProvider time) : IBatchIngestion
{
    public const string EventType = "sar.telemetry.reports-accepted.v1";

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
        var skew = options.Value.ClockSkewThreshold;

        // Screening: semantic rejection per report (ICD-001 section 2.5).
        var rejected = new List<RejectedReport>();
        var candidates = new List<LocationReport>();
        foreach (var report in batch.Reports)
        {
            if (ReportScreening.Screen(report, participation, incident, receivedAt, skew) is { } reason)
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
            Downlink = new Downlink
            {
                Messages = [], // the downlink queues of operations arrive with the alerts sprint (DD-4b)
                Collection = new DownlinkCollection { Mode = ReportScreening.CollectionMode(participation) },
                ConfigVersion = incident?.Version ?? 0, // interim: the version of the incident settings; per-participation field settings come with the field app (ICD-001 section 4.1)
            },
        };

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        db.Reports.AddRange(rows);
        db.Batches.Add(new BatchRow
        {
            BatchId = batch.BatchId,
            ParticipationId = participation.ParticipationId,
            ReceivedAt = receivedAt,
            ResultJson = JsonSerializer.Serialize(result, ContractJson.Options),
        });
        if (rows.Count > 0)
        {
            db.AddToOutbox(ReportsAcceptedEvent(batch, participation, rows, receivedAt), time);
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        return result;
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

    private static EventEnvelope ReportsAcceptedEvent(LocationBatch batch, ParticipationReadModel participation, List<ReportRow> rows, DateTimeOffset receivedAt) => new()
    {
        Id = Guid.NewGuid(),
        Type = EventType,
        Source = "telemetry",
        Time = receivedAt,
        IncidentId = participation.IncidentId,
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
