using Microsoft.EntityFrameworkCore;
using Sar.Contracts;

namespace Sar.Coverage.Infrastructure;

/// <summary>
/// The raw tracks of an incident with the exclusion status of every point and the status of the segment from the previous kept point
/// (ICD-002 section 4.2, FR-611, FR-603 AC 3, FR-604 AC 2). Only <c>coverage</c> knows why a point or segment produced no coverage, so the statuses
/// come from the engine's analysis of the stored track (ADR-0018 rules 2 to 4), not from a stored copy: they always reflect all received reports.
/// </summary>
internal sealed class TracksService(CoverageDbContext db, TimeProvider time)
{
    /// <summary>
    /// A participation whose last report was received longer ago than this does not hold <c>nextFromTime</c> back: otherwise one quiet participant
    /// would pin the cursor and turn every incremental refresh into a full load. The tail of its track is corrected by the full load the C2 does
    /// every 60 s (ICD-002 section 4.2).
    /// </summary>
    public static readonly TimeSpan CursorStaleAfter = TimeSpan.FromMinutes(5);

    /// <summary>The tracks, or <see langword="null"/> when the incident is unknown.</summary>
    /// <param name="incidentId">The incident.</param>
    /// <param name="participationIds">Limits the result to these participations; all of the incident when empty.</param>
    /// <param name="fromTime">Only points with <c>deviceTime</c> at or after this time are returned (incremental refresh).</param>
    public async Task<TracksResponse?> GetAsync(Guid incidentId, IReadOnlyCollection<Guid> participationIds, DateTimeOffset? fromTime, CancellationToken cancellationToken)
    {
        var incident = await db.Incidents.AsNoTracking().SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return null;
        }

        var participations = await db.Participations.AsNoTracking()
            .Where(p => p.IncidentId == incidentId && (participationIds.Count == 0 || participationIds.Contains(p.Id)))
            .OrderBy(p => p.Id)
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var tracks = new List<ParticipantTrack>();
        var restart = new List<DateTimeOffset>();
        foreach (var participation in participations)
        {
            var points = db.TrackPoints.AsNoTracking().Where(p => p.ParticipationId == participation.Id);
            var first = await points.MinAsync(p => (DateTimeOffset?)p.DeviceTime, cancellationToken).ConfigureAwait(false);
            var last = await points.MaxAsync(p => (DateTimeOffset?)p.DeviceTime, cancellationToken).ConfigureAwait(false);
            if (first is null || last is null || last < fromTime)
            {
                continue; // no points, or none at or after fromTime
            }

            // The statuses depend on the neighbors (ADR-0018 rules 3 and 4): analyze the requested period with its neighborhood.
            var analysis = await TrackSlice.AnalyzeAsync(db, participation, incident, fromTime is { } f && f > first.Value ? f : first.Value, last.Value, cancellationToken).ConfigureAwait(false);
            var shown = analysis.Points.Where(p => fromTime is null || p.DeviceTime >= fromTime).ToList();
            if (shown.Count == 0)
            {
                continue;
            }

            tracks.Add(new ParticipantTrack
            {
                ParticipationId = participation.Id,
                Points = [.. shown.Select(p => new TrackPoint
                {
                    Lat = p.Input.Latitude,
                    Lon = p.Input.Longitude,
                    DeviceTime = p.DeviceTime,
                    HorizontalAccuracyM = p.Input.HorizontalAccuracyM,
                    Status = p.Status,
                    SegmentFromPrevious = p.SegmentFromPrevious,
                })],
            });

            // Points whose status can still change when new reports arrive: the last two kept points and everything after them
            // (the jump rule looks at the next point, the segment rules at the next kept point; ADR-0018 rules 3, 4 and 8).
            var lastReceived = await points.MaxAsync(p => p.ReceivedAt, cancellationToken).ConfigureAwait(false);
            if (time.GetUtcNow() - lastReceived <= CursorStaleAfter)
            {
                var kept = analysis.Points.Where(p => p.IsKept).ToList();
                restart.Add(kept.Count >= 2 ? kept[^2].DeviceTime : analysis.Points[0].DeviceTime);
            }
        }

        // With nothing to re-cover (no points, or only quiet participations) the next refresh starts where this one did, or now.
        var next = restart.Count > 0 ? restart.Min() : fromTime ?? Truncate(time.GetUtcNow());
        return new TracksResponse { Tracks = tracks, NextFromTime = next };
    }

    private static DateTimeOffset Truncate(DateTimeOffset value) =>
        new(value.UtcTicks - (value.UtcTicks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
}
