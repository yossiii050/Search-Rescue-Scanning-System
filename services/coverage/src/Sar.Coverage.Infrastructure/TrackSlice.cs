using Microsoft.EntityFrameworkCore;
using Sar.Coverage.Engine;

namespace Sar.Coverage.Infrastructure;

/// <summary>
/// Loads and analyzes the part of a participation's stored track that a change can affect. The status of a point depends on its kept
/// neighbors (ADR-0018 rules 3 and 4), so the slice is the requested period plus the neighborhood, widened until two kept points exist on each
/// side or the track ends.
/// </summary>
internal static class TrackSlice
{
    private const int InitialNeighbors = 50;

    /// <summary>The analysis of the points with <c>DeviceTime</c> in <c>[from, to]</c> and their neighborhood.</summary>
    public static async Task<TrackAnalysis> AnalyzeAsync(
        CoverageDbContext db,
        ParticipationRow participation,
        IncidentRow incident,
        DateTimeOffset from,
        DateTimeOffset to,
        CancellationToken cancellationToken,
        Func<DateTimeOffset, Attribution>? attribution = null)
    {
        var history = EngineMapping.History(incident);
        var windows = EngineMapping.Windows(participation);
        var projection = EngineMapping.Projection(incident);

        for (var neighbors = InitialNeighbors; ; neighbors *= 4)
        {
            var before = await db.TrackPoints.AsNoTracking()
                .Where(p => p.ParticipationId == participation.Id && p.DeviceTime < from)
                .OrderByDescending(p => p.DeviceTime).ThenByDescending(p => p.Seq).Take(neighbors).ToListAsync(cancellationToken).ConfigureAwait(false);
            var after = await db.TrackPoints.AsNoTracking()
                .Where(p => p.ParticipationId == participation.Id && p.DeviceTime > to)
                .OrderBy(p => p.DeviceTime).ThenBy(p => p.Seq).Take(neighbors).ToListAsync(cancellationToken).ConfigureAwait(false);
            var middle = await db.TrackPoints.AsNoTracking()
                .Where(p => p.ParticipationId == participation.Id && p.DeviceTime >= from && p.DeviceTime <= to)
                .ToListAsync(cancellationToken).ConfigureAwait(false);

            var analysis = TrackAnalyzer.Analyze(before.Concat(middle).Concat(after).Select(EngineMapping.ToInput), windows, history, projection, attribution);
            var keptBefore = analysis.Points.Count(p => p.IsKept && p.DeviceTime < from);
            var keptAfter = analysis.Points.Count(p => p.IsKept && p.DeviceTime > to);
            if ((keptBefore >= 2 || before.Count < neighbors) && (keptAfter >= 2 || after.Count < neighbors))
            {
                return analysis;
            }
        }
    }
}
