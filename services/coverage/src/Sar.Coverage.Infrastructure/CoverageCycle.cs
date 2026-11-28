using System.Diagnostics;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using NetTopologySuite.IO;
using Sar.Contracts;
using Sar.Coverage.Engine;
using Sar.Messaging.Outbox;

namespace Sar.Coverage.Infrastructure;

/// <summary>
/// One processing cycle of one incident (ADR-0018 rules 13 and 14): recompute the dirty buckets and the aggregates and, in one transaction, store the
/// items and the aggregates, write the outbox events, assign the coverage-stream sequence, and clear the marks that were processed. A crash at any point
/// loses nothing: before the commit the marks are still there, after it the events are in the outbox (ADR-0003).
/// </summary>
internal sealed class CoverageCycle(CoverageDbContext db, AggregateRegistry registry, IOptions<CoverageOptions> options, TimeProvider time)
{
    /// <summary>Runs one cycle. Returns false when there was nothing to do.</summary>
    public async Task<bool> RunAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var incident = await db.Incidents.AsNoTracking().SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return false;
        }

        var marks = await db.DirtyBuckets.AsNoTracking().Where(m => m.IncidentId == incidentId).ToListAsync(cancellationToken).ConfigureAwait(false);
        var row = await db.Aggregates.SingleOrDefaultAsync(a => a.IncidentId == incidentId, cancellationToken).ConfigureAwait(false);
        var key = AggregateRegistry.SearchAreaKey(incident);
        var started = Stopwatch.GetTimestamp();
        var now = time.GetUtcNow();
        var refresh = row is not null && (row.NeedsRefresh || row.SearchAreaKey != (key ?? string.Empty));
        var gapsDue = row is { GapsDirty: true } && GapsIntervalElapsed(row, now);
        if (marks.Count == 0 && !refresh && !gapsDue)
        {
            return false;
        }

        try
        {
            var (processed, changed) = await CycleAsync(incident, marks, row, key, refresh, cancellationToken).ConfigureAwait(false);
            var committedAt = time.GetUtcNow();
            foreach (var mark in changed ? processed : [])
            {
                // Only marks that changed the coverage: the event that reflects the report is the one measured (NFR-105).
                CoverageMetrics.ReportToEventSeconds.Record(Math.Max(0, (committedAt - mark.ReceivedAt).TotalSeconds));
            }

            CoverageMetrics.CycleSeconds.Record(Stopwatch.GetElapsedTime(started).TotalSeconds);
            return true;
        }
        catch
        {
            // The in-memory aggregates may have been changed before the transaction failed: rebuild them from the database next time.
            db.ChangeTracker.Clear();
            registry.Drop(incidentId);
            throw;
        }
    }

    private async Task<(List<DirtyBucketRow> Processed, bool Changed)> CycleAsync(
        IncidentRow incident, List<DirtyBucketRow> marks, AggregateRow? row, string? key, bool refresh, CancellationToken cancellationToken)
    {
        var bucketSeconds = options.Value.BucketSeconds;
        var now = time.GetUtcNow();
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);

        var aggregate = await registry.GetAsync(db, incident, cancellationToken).ConfigureAwait(false);
        var participations = await db.Participations.AsNoTracking().Where(p => p.IncidentId == incident.Id).ToDictionaryAsync(p => p.Id, cancellationToken).ConfigureAwait(false);
        var projection = EngineMapping.Projection(incident);
        var tasks = await db.Tasks.AsNoTracking().Where(task => task.IncidentId == incident.Id).ToDictionaryAsync(task => task.Id, cancellationToken).ConfigureAwait(false);

        var upserted = new List<CoverageItem>();
        var engineUpserted = new List<EngineItem>();
        var removed = new List<Guid>();
        var processed = new List<DirtyBucketRow>();

        // Phase 1 (sequential, the DbContext is not thread-safe): load what each dirty participation needs.
        var loads = new List<(IGrouping<Guid, DirtyBucketRow> Group, ParticipationRow Participation, List<DateTimeOffset> Buckets, TrackAnalysis Analysis, string SourceType)>();
        foreach (var group in marks.GroupBy(m => m.ParticipationId).OrderBy(g => g.Key))
        {
            // A participation whose read model has not arrived yet: its marks stay until it does.
            if (!participations.TryGetValue(group.Key, out var participation))
            {
                continue;
            }

            var buckets = group.Select(m => m.BucketStart).ToList();
            var analysis = await TrackSlice.AnalyzeAsync(db, participation, incident, buckets.Min(), buckets.Max().AddSeconds(bucketSeconds).AddTicks(-1), cancellationToken, EngineMapping.AttributionOf(participation, tasks)).ConfigureAwait(false);
            var sourceType = await db.TrackPoints.AsNoTracking().Where(p => p.ParticipationId == participation.Id)
                .OrderByDescending(p => p.DeviceTime).Select(p => p.SourceType).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false) ?? "unknown";
            loads.Add((group, participation, buckets, analysis, sourceType));
        }

        // Phase 2 (parallel, bounded, pure): build the items and their transport geometry of different participations at once.
        // The result is indexed by participation order, so it does not depend on scheduling (S5-00, NFR-105).
        var built = new (IReadOnlyList<EngineItem> Items, Dictionary<Guid, (string Json, JsonElement Element)> Transports)[loads.Count];
        var parallel = new ParallelOptions { MaxDegreeOfParallelism = Math.Max(1, Math.Min(Environment.ProcessorCount, options.Value.MaxCycleParallelism)), CancellationToken = cancellationToken };
        await Parallel.ForAsync(0, loads.Count, parallel, (index, _) =>
        {
            var load = loads[index];
            var items = CoverageItems.Build(load.Participation.Id, load.Analysis, bucketSeconds, load.Buckets.ToHashSet());
            built[index] = (items, items.ToDictionary(i => i.ItemId, i => Transport(i, projection)));
            return ValueTask.CompletedTask;
        }).ConfigureAwait(false);

        // Phase 3 (sequential, in participation order): compare with the stored items and stage the changes.
        for (var index = 0; index < loads.Count; index++)
        {
            var (group, participation, buckets, _, sourceType) = loads[index];
            var items = built[index].Items;
            var existing = await db.Items.Where(i => i.ParticipationId == participation.Id && buckets.Contains(i.BucketStart)).ToListAsync(cancellationToken).ConfigureAwait(false);

            foreach (var item in items)
            {
                var (geometryJson, geometry) = built[index].Transports[item.ItemId];
                var stored = existing.FirstOrDefault(r => r.ItemId == item.ItemId);
                var plane = new WKBWriter().Write(item.Geometry);
                if (stored is not null && Same(stored, item, geometryJson, sourceType))
                {
                    continue; // unchanged: nothing to publish
                }

                if (stored is null)
                {
                    stored = new ItemRow { ItemId = item.ItemId, IncidentId = incident.Id, ParticipationId = participation.Id, BucketStart = item.BucketStart };
                    db.Items.Add(stored);
                }

                stored.TeamId = item.TeamId; // the attribution at the start of the segments (ADR-0024 rule 17), never the current one
                stored.TaskId = item.TaskId;
                stored.SourceType = sourceType;
                stored.Quality = item.Quality;
                stored.FromTime = item.FromTime;
                stored.ToTime = item.ToTime;
                stored.SweepWidthM = item.SweepWidthM;
                stored.GeometryJson = geometryJson;
                stored.GeometryPlane = plane;
                engineUpserted.Add(item);
                upserted.Add(ToDto(stored, geometry));
            }

            var kept = items.Select(i => i.ItemId).ToHashSet();
            foreach (var gone in existing.Where(r => !kept.Contains(r.ItemId)))
            {
                db.Items.Remove(gone); // an emptied item (FR-607): the C2 removes it
                removed.Add(gone.ItemId);
            }

            processed.AddRange(group);
        }

        if (row is null && processed.Count == 0)
        {
            // Only marks of participations whose read model has not arrived yet: nothing to compute, nothing to publish; the marks stay.
            await transaction.RollbackAsync(cancellationToken).ConfigureAwait(false);
            return (processed, false);
        }

        aggregate?.Apply(engineUpserted, removed);
        var stats = aggregate?.Statistics() ?? new CoverageStatistics(0, 0);
        var taskStatsJson = TaskStatistics(aggregate, tasks.Values, projection);
        var statsChanged = row is null || row.CoveredPct != stats.CoveredPct || row.LowAccuracySharePct != stats.LowAccuracySharePct || row.TaskStatsJson != taskStatsJson;

        row ??= db.Aggregates.Add(new AggregateRow { IncidentId = incident.Id }).Entity;
        row.CoveredPct = stats.CoveredPct;
        row.LowAccuracySharePct = stats.LowAccuracySharePct;
        row.TaskStatsJson = taskStatsJson;
        row.SearchAreaKey = key ?? string.Empty;
        row.NeedsRefresh = false;
        if (aggregate is not null && (upserted.Count > 0 || removed.Count > 0 || refresh))
        {
            row.GapsDirty = true; // gaps exist only for a search area the engine can compute (a circle, FR-207)
        }

        // coverage.updated: at most MaxItemsPerEvent items per event, each with its own sequence and the current statistics (ADR-0018 rule 14).
        var coverageStats = CoverageEvents.Stats(stats.CoveredPct, stats.LowAccuracySharePct, taskStatsJson);
        var size = options.Value.MaxItemsPerEvent;
        var chunks = upserted.Chunk(size).ToList();
        if (chunks.Count == 0 && (removed.Count > 0 || statsChanged))
        {
            chunks.Add([]);
        }

        for (var i = 0; i < chunks.Count; i++)
        {
            var seq = await CoverageSequence.NextAsync(db, incident.Id, cancellationToken).ConfigureAwait(false);
            db.AddToOutbox(CoverageEvents.Updated(incident.Id, seq, now, chunks[i], i == 0 ? removed : [], coverageStats), time);
        }

        // coverage.gaps-updated: when the uncovered part changed, at most once every GapsIntervalSec (ADR-0018 rule 14).
        if (aggregate is not null && row.GapsDirty && GapsIntervalElapsed(row, now))
        {
            var gaps = aggregate.Gaps();
            var transport = gaps.IsEmpty ? null : GeoJson.ToElement(TransportGeometry.ToTransport(gaps, projection, TransportGeometry.GapsToleranceM));
            var seq = await CoverageSequence.NextAsync(db, incident.Id, cancellationToken).ConfigureAwait(false);
            db.AddToOutbox(CoverageEvents.GapsUpdated(incident.Id, seq, now, new CoverageGaps { Uncovered = transport, ComputedAt = now, IsEstimate = true }), time);
            row.GapsJson = transport?.GetRawText();
            row.GapsComputedAt = now;
            row.GapsPublishedAt = now;
            row.GapsDirty = false;
        }

        // Clear exactly the marks that were processed: a mark re-set meanwhile has a new generation and stays.
        foreach (var mark in processed)
        {
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"DELETE FROM dirty_buckets WHERE participation_id = {mark.ParticipationId} AND bucket_start = {mark.BucketStart} AND generation = {mark.Generation}",
                cancellationToken).ConfigureAwait(false);
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        db.ChangeTracker.Clear();
        return (processed, upserted.Count > 0 || removed.Count > 0);
    }

    private bool GapsIntervalElapsed(AggregateRow row, DateTimeOffset now) =>
        row.GapsPublishedAt is null || (now - row.GapsPublishedAt.Value).TotalSeconds >= options.Value.GapsIntervalSec;

    /// <summary>The item geometry in transport form: simplified (0.25 m), WGS 84, 7 decimals (ADR-0018 rule 15). A degenerate simplification falls back to the unsimplified geometry.</summary>
    private static (string Json, JsonElement Element) Transport(EngineItem item, IProjection projection)
    {
        var element = GeoJson.ToElement(TransportGeometry.ToTransport(item.Geometry, projection))
            ?? GeoJson.ToElement(CoverageItems.ToWgs84(item.Geometry, projection))
            ?? throw new InvalidOperationException($"Item {item.ItemId} has no area geometry.");
        return (element.GetRawText(), element);
    }

    /// <summary>
    /// Per-task coverage % and low-accuracy share against the current task area, from all coverage regardless of the assignee (ADR-0024 rule 17, FR-608).
    /// A task without area geometry has no entry; a re-tasked area changes the denominator only, never the recorded items (FR-410 AC 2).
    /// </summary>
    private static string TaskStatistics(CoverageAggregate? aggregate, IEnumerable<TaskRow> tasks, IProjection projection)
    {
        var entries = new List<object>();
        if (aggregate is not null)
        {
            foreach (var task in tasks.Where(t => t.GeometryJson is not null).OrderBy(t => t.Id))
            {
                var area = TaskArea(task.GeometryJson!, projection);
                if (area is null)
                {
                    continue;
                }

                var s = aggregate.StatisticsWithin(area);
                entries.Add(new { taskId = task.Id, coveredPct = s.CoveredPct, lowAccuracySharePct = s.LowAccuracySharePct });
            }
        }

        return JsonSerializer.Serialize(entries, ContractJson.Options);
    }

    private static NetTopologySuite.Geometries.Polygon? TaskArea(string geometryJson, IProjection projection)
    {
        try
        {
            using var document = JsonDocument.Parse(geometryJson);
            var rings = document.RootElement.GetProperty("coordinates").EnumerateArray()
                .Select(ring => ring.EnumerateArray().Select(position =>
                {
                    var (x, y) = projection.Forward(position[1].GetDouble(), position[0].GetDouble()); // [lon, lat]
                    return new NetTopologySuite.Geometries.Coordinate(x, y);
                }).ToArray()).ToList();
            var factory = new NetTopologySuite.Geometries.GeometryFactory();
            var polygon = factory.CreatePolygon(factory.CreateLinearRing(rings[0]), [.. rings.Skip(1).Select(factory.CreateLinearRing)]);
            return polygon.IsValid ? polygon : null; // operations validated it (FR-401); a broken one has no statistics instead of failing the cycle
        }
        catch (Exception error) when (error is JsonException or KeyNotFoundException or InvalidOperationException or ArgumentException)
        {
            return null;
        }
    }

    private static bool Same(ItemRow stored, EngineItem item, string geometryJson, string sourceType) =>
        stored.GeometryJson == geometryJson
        && stored.FromTime == item.FromTime
        && stored.ToTime == item.ToTime
        && stored.SweepWidthM == item.SweepWidthM
        && stored.Quality == item.Quality
        && stored.TeamId == item.TeamId
        && stored.TaskId == item.TaskId
        && stored.SourceType == sourceType;

    public static CoverageItem ToDto(ItemRow r, JsonElement geometry) => new()
    {
        ItemId = r.ItemId,
        ParticipationId = r.ParticipationId,
        TeamId = r.TeamId,
        TaskId = r.TaskId,
        SourceType = r.SourceType,
        Type = CoverageItemKinds.Area,
        Depth = CoverageItemKinds.Thorough,
        Quality = r.Quality,
        Geometry = geometry,
        FromTime = r.FromTime,
        ToTime = r.ToTime,
        SweepWidthM = r.SweepWidthM,
    };
}
