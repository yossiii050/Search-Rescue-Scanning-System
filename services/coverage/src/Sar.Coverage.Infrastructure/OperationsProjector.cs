using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Sar.Contracts;
using Sar.Coverage.Engine;
using Sar.Messaging;
using CollectionWindow = Sar.Contracts.CollectionWindow;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Coverage.Infrastructure;

/// <summary>
/// Projects <c>sar.operations.*</c> events into the read models. The events are self-contained (ICD-004 section 2.1): the event with the
/// highest <c>version</c> per aggregate wins, so duplicates, redeliveries, and out-of-order events cannot corrupt the model. The event id is
/// recorded in the same transaction (idempotency by id, ADR-0003 rule 3). The projection origin of an incident is taken from the first
/// event and never changes (ADR-0018 rule 1). A change of a participation's collection windows marks the overlapping buckets dirty (rule 8);
/// a settings change marks nothing (rule 5).
/// </summary>
internal sealed partial class OperationsProjector(CoverageDbContext db, IOptions<CoverageOptions> options, TimeProvider time, ILogger<OperationsProjector> logger)
{
    public const string IncidentUpdated = "sar.operations.incident-updated.v1";
    public const string ParticipationUpserted = "sar.operations.participation-upserted.v1";
    public const string TaskUpserted = "sar.operations.task-upserted.v1";

    public async ValueTask ProjectAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(envelope);

        // Only reading the payload can make an event permanently unusable; a failure while applying it (the database) is retried by redelivery.
        switch (envelope.Type)
        {
            case IncidentUpdated:
                if (TryRead<IncidentUpdatedData>(envelope) is { } incident)
                {
                    await ApplyAsync(envelope, incident, cancellationToken).ConfigureAwait(false);
                }

                break;
            case ParticipationUpserted:
                if (TryRead<ParticipationUpsertedData>(envelope) is { } participation)
                {
                    await ApplyAsync(envelope, participation, cancellationToken).ConfigureAwait(false);
                }

                break;
            case TaskUpserted:
                if (TryRead<IncidentTask>(envelope) is { } task)
                {
                    await ApplyAsync(envelope, task, cancellationToken).ConfigureAwait(false);
                }

                break;
            default:
                LogUnknown(envelope.Type, envelope.Id); // an event type of a later version: nothing to do
                break;
        }
    }

    private T? TryRead<T>(EventEnvelope envelope)
        where T : class
    {
        try
        {
            return JsonSerializer.Deserialize<T>(envelope.Data.GetRawText(), ContractJson.Options);
        }
        catch (JsonException error)
        {
            // A payload that cannot be read can never be applied: skip (acknowledge) it instead of redelivering it forever.
            LogUnreadable(error, envelope.Type, envelope.Id);
            return null;
        }
    }

    private async Task ApplyAsync(EventEnvelope envelope, IncidentUpdatedData data, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        if (!await MarkProcessedAsync(envelope.Id, cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        var id = data.Incident.IncidentId;
        var row = await db.Incidents.SingleOrDefaultAsync(i => i.Id == id, cancellationToken).ConfigureAwait(false);
        if (row is null)
        {
            // First sight: the projection origin is fixed here for the life of the incident (ADR-0018 rule 1).
            row = new IncidentRow { Id = id, OriginLat = data.Incident.PrimaryReferencePoint.Lat, OriginLon = data.Incident.PrimaryReferencePoint.Lon };
            db.Incidents.Add(row);
        }
        else if (row.Version >= data.Incident.Version)
        {
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            return; // older or equal version: ignore
        }

        var searchAreaChanged = row.SearchRadiusM != data.Incident.SearchAreaShape.RadiusM
            || row.ReferenceLat != data.Incident.PrimaryReferencePoint.Lat
            || row.ReferenceLon != data.Incident.PrimaryReferencePoint.Lon
            || row.SearchAreaShapeType != data.Incident.SearchAreaShape.Type;
        row.Mode = data.Incident.Mode;
        row.State = data.Incident.State;
        row.ReferenceLat = data.Incident.PrimaryReferencePoint.Lat;
        row.ReferenceLon = data.Incident.PrimaryReferencePoint.Lon;
        row.SearchAreaShapeType = data.Incident.SearchAreaShape.Type;
        row.SearchRadiusM = data.Incident.SearchAreaShape.RadiusM;
        row.SettingsHistory = EngineMapping.HistoryOf(data);
        row.OpenedAt = data.OpenedAt;
        row.ClosedAt = data.ClosedAt;
        row.DisconnectedAt = data.Incident.DisconnectedAt;
        row.Version = data.Incident.Version;
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        if (searchAreaChanged)
        {
            // The statistics and the gaps depend on the search area: the next cycle recomputes them.
            await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE aggregates SET needs_refresh = true WHERE incident_id = {id}", cancellationToken).ConfigureAwait(false);
        }

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    private async Task ApplyAsync(EventEnvelope envelope, ParticipationUpsertedData data, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        if (!await MarkProcessedAsync(envelope.Id, cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        var row = await db.Participations.SingleOrDefaultAsync(p => p.Id == data.ParticipationId, cancellationToken).ConfigureAwait(false);
        var oldWindows = row?.CollectionWindows ?? [];
        if (row is null)
        {
            row = new ParticipationRow { Id = data.ParticipationId };
            db.Participations.Add(row);
        }
        else if (row.Version >= data.Version)
        {
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            return;
        }

        var attributionChanged = row.TeamId != data.TeamId || row.TaskId != data.TaskId;
        if (attributionChanged)
        {
            // ADR-0024 rule 17: the attribution changes from the event time; segments that started earlier keep theirs (FR-313 AC 2).
            row.AttributionHistory = [.. row.AttributionHistory, new AttributionEntry(row.AttributionHistory.Count > 0 && row.AttributionHistory[^1].From > envelope.Time ? row.AttributionHistory[^1].From : envelope.Time, data.TeamId, data.TaskId)];
        }

        row.IncidentId = envelope.IncidentId;
        row.TeamId = data.TeamId;
        row.TaskId = data.TaskId;
        row.IsSimulated = data.IsSimulated;
        row.UserId = data.UserId;
        row.State = data.State;
        row.CollectionWindows = [.. data.CollectionWindows];
        row.EndedAt = data.EndedAt;
        row.Version = data.Version;
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);

        await MarkWindowChangeAsync(row, oldWindows, cancellationToken).ConfigureAwait(false);
        if (attributionChanged)
        {
            await MarkAttributionChangeAsync(row, envelope.Time, cancellationToken).ConfigureAwait(false);
        }
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// A task: its current area and sweep-width history (ADR-0024 rule 17). A change marks no bucket, so recorded items never change (FR-410 AC 2); the
    /// statistics of the task are recomputed by the next cycle against the new area.
    /// </summary>
    private async Task ApplyAsync(EventEnvelope envelope, IncidentTask data, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        if (!await MarkProcessedAsync(envelope.Id, cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        var row = await db.Tasks.SingleOrDefaultAsync(t => t.Id == data.TaskId, cancellationToken).ConfigureAwait(false);
        if (row is null)
        {
            row = new TaskRow { Id = data.TaskId };
            db.Tasks.Add(row);
        }
        else if (row.Version >= data.Version)
        {
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            return;
        }

        row.IncidentId = envelope.IncidentId;
        row.Version = data.Version;
        row.GeometryJson = data.Geometry is { ValueKind: JsonValueKind.Object } geometry && geometry.TryGetProperty("type", out var type) && type.GetString() == "Polygon"
            ? geometry.GetRawText()
            : null;
        var widthChanged = row.SweepWidthHistory.Count == 0 || row.SweepWidthHistory[^1].SweepWidthM != data.SweepWidthM;
        if (widthChanged)
        {
            // Entries stay in ascending time order, which the lookup relies on, even for an event whose time is earlier than the last entry.
            var from = row.SweepWidthHistory.Count > 0 && row.SweepWidthHistory[^1].From > envelope.Time ? row.SweepWidthHistory[^1].From : envelope.Time;
            row.SweepWidthHistory = [.. row.SweepWidthHistory, new SweepWidthEntry(from, data.SweepWidthM)];
        }

        if (!await db.Aggregates.AnyAsync(a => a.IncidentId == envelope.IncidentId, cancellationToken).ConfigureAwait(false))
        {
            db.Aggregates.Add(new AggregateRow { IncidentId = envelope.IncidentId });
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE aggregates SET needs_refresh = true WHERE incident_id = {envelope.IncidentId}", cancellationToken).ConfigureAwait(false);
        if (widthChanged)
        {
            // A new width applies to segments that start after the event time (FR-601 AC 1): the buckets of the participations that work on the task are recomputed from there on.
            var working = await db.Participations.Where(p => p.IncidentId == envelope.IncidentId && p.AttributionHistory.Any()).ToListAsync(cancellationToken).ConfigureAwait(false);
            foreach (var participation in working.Where(p => p.AttributionHistory.Any(a => a.TaskId == data.TaskId)))
            {
                await MarkAttributionChangeAsync(participation, envelope.Time, cancellationToken).ConfigureAwait(false);
            }
        }

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// A new attribution applies to segments that start at or after the event time (ADR-0024 rule 17): the buckets from there to the latest stored point
    /// are recomputed, so points that arrived before this event are attributed correctly. Earlier buckets are not touched (FR-313 AC 2).
    /// </summary>
    private async Task MarkAttributionChangeAsync(ParticipationRow row, DateTimeOffset from, CancellationToken cancellationToken)
    {
        var latestPoint = await db.TrackPoints.Where(p => p.ParticipationId == row.Id).MaxAsync(p => (DateTimeOffset?)p.DeviceTime, cancellationToken).ConfigureAwait(false);
        if (latestPoint is null || latestPoint.Value < from)
        {
            return;
        }

        var buckets = DirtyRange.ForWindowChange(from, latestPoint.Value, options.Value.BucketSeconds);
        await DirtyBuckets.MarkAsync(db, row.IncidentId, row.Id, buckets, time.GetUtcNow(), time.GetUtcNow(), cancellationToken).ConfigureAwait(false);
    }

    /// <summary>A change of the collection windows marks every bucket that overlaps a changed window (rule 8); an open window extends to the latest stored point.</summary>
    private async Task MarkWindowChangeAsync(ParticipationRow row, List<CollectionWindow> oldWindows, CancellationToken cancellationToken)
    {
        var changed = oldWindows.Except(row.CollectionWindows).Concat(row.CollectionWindows.Except(oldWindows)).ToList();
        if (changed.Count == 0)
        {
            return;
        }

        var points = db.TrackPoints.Where(p => p.ParticipationId == row.Id);
        var latestPoint = await points.MaxAsync(p => (DateTimeOffset?)p.DeviceTime, cancellationToken).ConfigureAwait(false);
        var earliestPoint = await points.MinAsync(p => (DateTimeOffset?)p.DeviceTime, cancellationToken).ConfigureAwait(false);
        if (latestPoint is null || earliestPoint is null)
        {
            return; // no points yet: nothing to recompute
        }

        // Only buckets that can hold points matter: the changed period is clipped to the stored track.
        var from = changed.Min(w => w.From);
        var to = changed.Max(w => w.To ?? (latestPoint.Value > w.From ? latestPoint.Value : w.From));
        from = from > earliestPoint.Value ? from : earliestPoint.Value;
        to = to < latestPoint.Value ? to : latestPoint.Value;
        if (to < from)
        {
            return;
        }

        var buckets = DirtyRange.ForWindowChange(from, to, options.Value.BucketSeconds);
        await DirtyBuckets.MarkAsync(db, row.IncidentId, row.Id, buckets, time.GetUtcNow(), time.GetUtcNow(), cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Records the event id; false when it was recorded before (a duplicate delivery).</summary>
    private async Task<bool> MarkProcessedAsync(Guid eventId, CancellationToken cancellationToken)
    {
        var inserted = await db.Database.ExecuteSqlInterpolatedAsync(
            $"INSERT INTO processed_events (event_id, processed_at) VALUES ({eventId}, {time.GetUtcNow()}) ON CONFLICT (event_id) DO NOTHING",
            cancellationToken).ConfigureAwait(false);
        return inserted == 1;
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Ignored event {EventId} of unknown type {EventType}")]
    private partial void LogUnknown(string eventType, Guid eventId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Skipped event {EventId} of type {EventType}: its data cannot be read")]
    private partial void LogUnreadable(Exception error, string eventType, Guid eventId);
}
