using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Npgsql;
using NpgsqlTypes;
using Sar.Contracts;
using Sar.Coverage.Engine;
using Sar.Messaging;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Coverage.Infrastructure;

/// <summary>
/// Moves accepted reports into the track working copy (ADR-0018 rules 2 and 13). In one transaction the handler records the event id, inserts
/// the points (idempotent by <c>(sourceId, seq)</c>), and marks the dirty buckets, then the event is acknowledged: a crash loses nothing.
/// The dirty range of a new point runs from the second kept point before it to the second kept point after it (rule 8); the kept points come
/// from the engine's analysis of the stored track around the new points. The streams are not ordered: a report can arrive before the read model
/// of its incident or participation. The points are stored anyway (the track does not depend on the read models) and, because the analysis is not
/// possible yet, every bucket of the participation's stored track is marked dirty; the processing cycle (S3-06) waits for the read models.
/// </summary>
internal sealed partial class TrackIntake(CoverageDbContext db, IOptions<CoverageOptions> options, TimeProvider time, ILogger<TrackIntake> logger)
{
    public const string ReportsAccepted = "sar.telemetry.reports-accepted.v1";

    private const int InitialNeighbors = 50;

    public async ValueTask HandleAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(envelope);
        if (envelope.Type != ReportsAccepted)
        {
            LogUnknown(envelope.Type, envelope.Id);
            return;
        }

        ReportsAcceptedData? data;
        try
        {
            data = JsonSerializer.Deserialize<ReportsAcceptedData>(envelope.Data.GetRawText(), ContractJson.Options);
        }
        catch (JsonException error)
        {
            LogUnreadable(error, envelope.Type, envelope.Id); // can never be applied: acknowledge instead of redelivering forever
            return;
        }

        if (data is null)
        {
            return;
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        var incident = await db.Incidents.AsNoTracking().SingleOrDefaultAsync(i => i.Id == envelope.IncidentId, cancellationToken).ConfigureAwait(false);
        var participation = await db.Participations.AsNoTracking().SingleOrDefaultAsync(p => p.Id == data.ParticipationId, cancellationToken).ConfigureAwait(false);
        var inserted = await db.Database.ExecuteSqlInterpolatedAsync(
            $"INSERT INTO processed_events (event_id, processed_at) VALUES ({envelope.Id}, {time.GetUtcNow()}) ON CONFLICT (event_id) DO NOTHING",
            cancellationToken).ConfigureAwait(false);
        if (inserted == 0)
        {
            return; // a duplicate delivery: nothing to do
        }

        var added = await InsertPointsAsync(envelope.IncidentId, data, cancellationToken).ConfigureAwait(false);
        if (added.Count > 0)
        {
            var buckets = incident is null || participation is null
                ? await WholeTrackBucketsAsync(data.ParticipationId, cancellationToken).ConfigureAwait(false)
                : await DirtyBucketsOfAsync(incident, participation, added, cancellationToken).ConfigureAwait(false);
            await DirtyBuckets.MarkAsync(db, envelope.IncidentId, data.ParticipationId, buckets, time.GetUtcNow(), cancellationToken).ConfigureAwait(false);
        }

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Inserts the reports that are new; returns the device times of the points that were actually added (a duplicate adds none).</summary>
    private async Task<List<DateTimeOffset>> InsertPointsAsync(Guid incidentId, ReportsAcceptedData data, CancellationToken cancellationToken)
    {
        var reports = data.Reports;
        var connection = (NpgsqlConnection)db.Database.GetDbConnection();
        var transaction = (NpgsqlTransaction)db.Database.CurrentTransaction!.GetDbTransaction();
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO track_points (source_id, seq, participation_id, incident_id, source_type, device_time, received_at, lat, lon, horizontal_accuracy_m, low_accuracy)
            SELECT @source, t.seq, @participation, @incident, @sourceType, t.device_time, t.received_at, t.lat, t.lon, t.accuracy, t.low
            FROM unnest(@seqs, @deviceTimes, @receivedAts, @lats, @lons, @accuracies, @lows) AS t(seq, device_time, received_at, lat, lon, accuracy, low)
            ON CONFLICT (source_id, seq) DO NOTHING
            RETURNING device_time
            """,
            connection,
            transaction);
        command.Parameters.AddWithValue("source", data.SourceId);
        command.Parameters.AddWithValue("participation", data.ParticipationId);
        command.Parameters.AddWithValue("incident", incidentId);
        command.Parameters.AddWithValue("sourceType", data.SourceType);
        command.Parameters.Add(new NpgsqlParameter("seqs", NpgsqlDbType.Array | NpgsqlDbType.Bigint) { Value = reports.Select(r => r.Seq).ToArray() });
        command.Parameters.Add(new NpgsqlParameter("deviceTimes", NpgsqlDbType.Array | NpgsqlDbType.TimestampTz) { Value = reports.Select(r => r.DeviceTime.UtcDateTime).ToArray() });
        command.Parameters.Add(new NpgsqlParameter("receivedAts", NpgsqlDbType.Array | NpgsqlDbType.TimestampTz) { Value = reports.Select(r => r.ReceivedAt.UtcDateTime).ToArray() });
        command.Parameters.Add(new NpgsqlParameter("lats", NpgsqlDbType.Array | NpgsqlDbType.Double) { Value = reports.Select(r => r.Lat).ToArray() });
        command.Parameters.Add(new NpgsqlParameter("lons", NpgsqlDbType.Array | NpgsqlDbType.Double) { Value = reports.Select(r => r.Lon).ToArray() });
        command.Parameters.Add(new NpgsqlParameter("accuracies", NpgsqlDbType.Array | NpgsqlDbType.Double) { Value = reports.Select(r => r.HorizontalAccuracyM).ToArray() });
        command.Parameters.Add(new NpgsqlParameter("lows", NpgsqlDbType.Array | NpgsqlDbType.Boolean) { Value = reports.Select(r => r.LowAccuracy).ToArray() });

        var added = new List<DateTimeOffset>();
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            added.Add(new DateTimeOffset(reader.GetDateTime(0), TimeSpan.Zero));
        }

        return added;
    }

    /// <summary>Every bucket from the first to the last stored point of the participation (used while the read models are missing).</summary>
    private async Task<IReadOnlyList<DateTimeOffset>> WholeTrackBucketsAsync(Guid participationId, CancellationToken cancellationToken)
    {
        var points = db.TrackPoints.AsNoTracking().Where(p => p.ParticipationId == participationId);
        var first = await points.MinAsync(p => p.DeviceTime, cancellationToken).ConfigureAwait(false);
        var last = await points.MaxAsync(p => p.DeviceTime, cancellationToken).ConfigureAwait(false);
        return DirtyRange.ForWindowChange(first, last, options.Value.BucketSeconds);
    }

    /// <summary>
    /// The union of the dirty ranges of the earliest and the latest new point, from the engine's analysis of the stored track around them.
    /// The neighborhood is widened until two kept points exist on each side, or the track ends.
    /// </summary>
    private async Task<IReadOnlyList<DateTimeOffset>> DirtyBucketsOfAsync(IncidentRow incident, ParticipationRow participation, List<DateTimeOffset> added, CancellationToken cancellationToken)
    {
        var first = added.Min();
        var last = added.Max();
        var bucketSeconds = options.Value.BucketSeconds;
        var history = EngineMapping.History(incident);
        var windows = EngineMapping.Windows(participation);
        var projection = EngineMapping.Projection(incident);

        for (var neighbors = InitialNeighbors; ; neighbors *= 4)
        {
            var before = await db.TrackPoints.AsNoTracking()
                .Where(p => p.ParticipationId == participation.Id && p.DeviceTime < first)
                .OrderByDescending(p => p.DeviceTime).ThenByDescending(p => p.Seq).Take(neighbors).ToListAsync(cancellationToken).ConfigureAwait(false);
            var after = await db.TrackPoints.AsNoTracking()
                .Where(p => p.ParticipationId == participation.Id && p.DeviceTime > last)
                .OrderBy(p => p.DeviceTime).ThenBy(p => p.Seq).Take(neighbors).ToListAsync(cancellationToken).ConfigureAwait(false);
            var middle = await db.TrackPoints.AsNoTracking()
                .Where(p => p.ParticipationId == participation.Id && p.DeviceTime >= first && p.DeviceTime <= last)
                .ToListAsync(cancellationToken).ConfigureAwait(false);

            var analysis = TrackAnalyzer.Analyze(before.Concat(middle).Concat(after).Select(EngineMapping.ToInput), windows, history, projection);
            var keptBefore = analysis.Points.Count(p => p.IsKept && p.DeviceTime < first);
            var keptAfter = analysis.Points.Count(p => p.IsKept && p.DeviceTime > last);
            var complete = (keptBefore >= 2 || before.Count < neighbors) && (keptAfter >= 2 || after.Count < neighbors);
            if (!complete)
            {
                continue;
            }

            // From the start of the first point's range to the end of the last point's range, every bucket in between (a batch may span several).
            var ends = DirtyRange.ForNewPoint(analysis, first, bucketSeconds).Concat(DirtyRange.ForNewPoint(analysis, last, bucketSeconds)).ToList();
            return DirtyRange.ForWindowChange(ends.Min(), ends.Max(), bucketSeconds);
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Ignored event {EventId} of unknown type {EventType}")]
    private partial void LogUnknown(string eventType, Guid eventId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Skipped event {EventId} of type {EventType}: its data cannot be read")]
    private partial void LogUnreadable(Exception error, string eventType, Guid eventId);
}
