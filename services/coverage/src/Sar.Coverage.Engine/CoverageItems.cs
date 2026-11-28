using NetTopologySuite.Geometries;
using NetTopologySuite.Operation.Union;

namespace Sar.Coverage.Engine;

/// <summary>
/// One coverage item of a participation: the union of the coverable runs of one time bucket and one
/// quality (ADR-0018 rule 6). The geometry is in the incident's local plane (meters); use
/// <see cref="CoverageItems.ToWgs84"/> for WGS 84.
/// </summary>
public sealed record EngineItem(
    Guid ItemId,
    Guid ParticipationId,
    DateTimeOffset BucketStart,
    string Quality,
    string Type,
    string Depth,
    Geometry Geometry,
    DateTimeOffset FromTime,
    DateTimeOffset ToTime,
    double SweepWidthM,
    Guid? TeamId = null,
    Guid? TaskId = null);

public static class CoverageItems
{
    /// <summary>Segments of the circle approximation per quadrant (ADR-0018 rule 6).</summary>
    public const int QuadrantSegments = 8;

    private static readonly GeometryFactory Factory = new();

    /// <summary>Start of the time bucket that contains <paramref name="time"/>.</summary>
    public static DateTimeOffset BucketStart(DateTimeOffset time, int bucketSeconds)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(bucketSeconds);

        var seconds = time.ToUnixTimeMilliseconds() / 1000.0;
        var index = (long)Math.Floor(seconds / bucketSeconds);
        return DateTimeOffset.FromUnixTimeSeconds(index * bucketSeconds);
    }

    /// <summary>
    /// Builds the items of one participation, ordered by bucket start and then quality. A segment belongs to
    /// the bucket of its start time. A coverable segment is buffered by half its sweep width with round caps;
    /// a kept point produces a disc of radius W/2 only when each neighbor segment is absent, a gap, or a
    /// zero-length coverable segment (ADR-0020 rule 1): a neighbor flagged over-foot-speed suppresses the disc.
    /// With <paramref name="onlyBuckets"/> only those buckets are built (used to recompute dirty buckets).
    /// A bucket and quality without coverage produce no item.
    /// </summary>
    public static IReadOnlyList<EngineItem> Build(
        Guid participationId,
        TrackAnalysis analysis,
        int bucketSeconds,
        IReadOnlySet<DateTimeOffset>? onlyBuckets = null)
    {
        ArgumentNullException.ThrowIfNull(analysis);

        // The key adds the attribution at the segment start (ADR-0024 rule 17): segments of one bucket with different team or task are different items.
        var parts = new SortedDictionary<(DateTimeOffset Bucket, string Quality, Guid? TeamId, Guid? TaskId), List<Part>>(
            Comparer<(DateTimeOffset Bucket, string Quality, Guid? TeamId, Guid? TaskId)>.Create(
                (a, b) =>
                {
                    if (a.Bucket != b.Bucket)
                    {
                        return a.Bucket.CompareTo(b.Bucket);
                    }

                    var quality = string.CompareOrdinal(a.Quality, b.Quality);
                    if (quality != 0)
                    {
                        return quality;
                    }

                    var team = Nullable.Compare(a.TeamId, b.TeamId);
                    return team != 0 ? team : Nullable.Compare(a.TaskId, b.TaskId);
                }));

        void Add(DateTimeOffset bucket, string quality, Guid? teamId, Guid? taskId, Part part)
        {
            if (onlyBuckets is not null && !onlyBuckets.Contains(bucket))
            {
                return;
            }

            if (!parts.TryGetValue((bucket, quality, teamId, taskId), out var list))
            {
                list = [];
                parts[(bucket, quality, teamId, taskId)] = list;
            }

            list.Add(part);
        }

        // ADR-0018 rule 6: consecutive coverable segments of the same bucket, quality, and sweep width form one
        // run, a single LineString buffered once (one buffer per run instead of one capsule per segment).
        var coveredByLine = new HashSet<AnalyzedPoint>(ReferenceEqualityComparer.Instance);
        var run = new List<AnalyzedSegment>();

        void FlushRun()
        {
            if (run.Count == 0)
            {
                return;
            }

            var coordinates = new Coordinate[run.Count + 1];
            coordinates[0] = new Coordinate(run[0].From.X, run[0].From.Y);
            for (var i = 0; i < run.Count; i++)
            {
                coordinates[i + 1] = new Coordinate(run[i].To.X, run[i].To.Y);
            }

            var width = run[0].SweepWidthM;
            Add(
                BucketStart(run[0].From.DeviceTime, bucketSeconds),
                run[0].Quality,
                run[0].TeamId,
                run[0].TaskId,
                new Part(Factory.CreateLineString(coordinates).Buffer(width / 2.0, QuadrantSegments), run[0].From.DeviceTime, run[^1].To.DeviceTime, width));
            run.Clear();
        }

        foreach (var segment in analysis.Segments)
        {
            if (segment.Status != SegmentStatus.Coverage || segment.LengthM <= 0)
            {
                FlushRun();
                continue;
            }

            coveredByLine.Add(segment.From);
            coveredByLine.Add(segment.To);
            if (run.Count > 0)
            {
                var last = run[^1];
                if (!ReferenceEquals(last.To, segment.From)
                    || last.Quality != segment.Quality
                    || last.SweepWidthM != segment.SweepWidthM
                    || last.TeamId != segment.TeamId
                    || last.TaskId != segment.TaskId
                    || BucketStart(last.From.DeviceTime, bucketSeconds) != BucketStart(segment.From.DeviceTime, bucketSeconds))
                {
                    FlushRun();
                }
            }

            run.Add(segment);
        }

        FlushRun();

        var nextToVehicleSpeed = new HashSet<AnalyzedPoint>(ReferenceEqualityComparer.Instance);
        foreach (var segment in analysis.Segments)
        {
            if (segment.Status == SegmentStatus.OverFootSpeed)
            {
                nextToVehicleSpeed.Add(segment.From);
                nextToVehicleSpeed.Add(segment.To);
            }
        }

        foreach (var point in analysis.Points)
        {
            if (!point.IsKept || coveredByLine.Contains(point) || nextToVehicleSpeed.Contains(point))
            {
                continue;
            }

            var quality = point.Status == PointStatus.LowAccuracy ? CoverageQuality.LowAccuracy : CoverageQuality.Normal;
            var disc = Factory.CreatePoint(new Coordinate(point.X, point.Y)).Buffer(point.SweepWidthM / 2.0, QuadrantSegments);
            Add(
                BucketStart(point.DeviceTime, bucketSeconds),
                quality,
                point.TeamId,
                point.TaskId,
                new Part(disc, point.DeviceTime, point.DeviceTime, point.SweepWidthM));
        }

        var items = new List<EngineItem>(parts.Count);
        foreach (var ((bucket, quality, teamId, taskId), list) in parts)
        {
            var union = UnaryUnionOp.Union(list.Select(p => p.Geometry).ToList());
            if (union is null || union.IsEmpty)
            {
                continue;
            }

            items.Add(new EngineItem(
                ItemIds.ForItem(participationId, bucket, quality, teamId, taskId),
                participationId,
                bucket,
                quality,
                CoverageItemKinds.Area,
                CoverageItemKinds.Thorough,
                union,
                list.Min(p => p.From),
                list.Max(p => p.To),
                list.Max(p => p.SweepWidthM),
                teamId,
                taskId));
        }

        return items;
    }

    /// <summary>Converts an item geometry from the local plane to WGS 84 (coordinates are [longitude, latitude]).</summary>
    public static Geometry ToWgs84(Geometry planeGeometry, IProjection projection)
    {
        ArgumentNullException.ThrowIfNull(planeGeometry);
        ArgumentNullException.ThrowIfNull(projection);

        var copy = planeGeometry.Copy();
        copy.Apply(new InverseFilter(projection));
        copy.GeometryChanged();
        return copy;
    }

    private sealed record Part(Geometry Geometry, DateTimeOffset From, DateTimeOffset To, double SweepWidthM);

    private sealed class InverseFilter(IProjection projection) : ICoordinateSequenceFilter
    {
        public bool Done => false;

        public bool GeometryChanged => true;

        public void Filter(CoordinateSequence seq, int i)
        {
            var (lat, lon) = projection.Inverse(seq.GetX(i), seq.GetY(i));
            seq.SetX(i, lon);
            seq.SetY(i, lat);
        }
    }
}
