using NetTopologySuite.Geometries;
using NetTopologySuite.Operation.Union;
using static Sar.Coverage.Engine.Tests.TestData;

namespace Sar.Coverage.Engine.Tests;

/// <summary>S5-00 (#172): coverable runs are buffered once (ADR-0018 rule 6) and the result stays the union of the per-segment capsules.</summary>
public class RunBufferingTests
{
    private static readonly GeometryFactory Factory = new();

    /// <summary>A zig-zag lane sweep over several buckets with a gap and a low-accuracy stretch.</summary>
    private static List<TrackPointInput> Fixture(int seed = 3)
    {
        var random = new Random(seed);
        var points = new List<TrackPointInput>();
        double east = 0, north = 0;
        var heading = 1.0;
        for (var i = 0; i < 700; i++)
        {
            east += heading * 4;
            if (i % 40 == 39)
            {
                heading = -heading;
                north += 18;
            }

            if (i == 300)
            {
                east += 400; // a gap: too far for a segment
            }

            points.Add(Point(i * 4, east + random.NextDouble(), north + random.NextDouble(), lowAccuracy: i is >= 500 and < 540, seq: i));
        }

        return points;
    }

    /// <summary>The previous construction: one capsule per coverable segment, united per bucket and quality.</summary>
    private static Dictionary<Guid, Geometry> PerSegmentReference(TrackAnalysis analysis)
    {
        var groups = new Dictionary<(DateTimeOffset, string), List<Geometry>>();
        foreach (var s in analysis.Segments.Where(s => s.Status == SegmentStatus.Coverage && s.LengthM > 0))
        {
            var key = (CoverageItems.BucketStart(s.From.DeviceTime, BucketSeconds), s.Quality);
            if (!groups.TryGetValue(key, out var list))
            {
                groups[key] = list = [];
            }

            list.Add(Factory.CreateLineString([new Coordinate(s.From.X, s.From.Y), new Coordinate(s.To.X, s.To.Y)])
                .Buffer(s.SweepWidthM / 2.0, CoverageItems.QuadrantSegments));
        }

        return groups.ToDictionary(g => ItemIds.ForItem(Participation, g.Key.Item1, g.Key.Item2), g => UnaryUnionOp.Union(g.Value));
    }

    [Fact]
    public void Run_buffering_equals_the_union_of_per_segment_capsules_within_tolerance()
    {
        var analysis = Analyze(Fixture());
        var items = CoverageItems.Build(Participation, analysis, BucketSeconds);
        var reference = PerSegmentReference(analysis);

        Assert.Equal(reference.Count, items.Count);
        foreach (var item in items)
        {
            var expected = reference[item.ItemId];
            var difference = item.Geometry.SymmetricDifference(expected).Area;
            Assert.True(difference <= 0.001 * expected.Area, $"item {item.ItemId}: difference {difference} of {expected.Area} m2");
        }
    }

    [Fact]
    public void A_gap_splits_the_runs_and_is_not_covered()
    {
        var items = Items(Fixture());
        var union = UnaryUnionOp.Union(items.Select(i => i.Geometry).ToList());
        // The jump of 400 m east at point 300 is a gap segment: nothing covers its midpoint.
        var analysis = Analyze(Fixture());
        var gap = analysis.Segments.Single(s => s.Status == SegmentStatus.Gap);
        var middle = Factory.CreatePoint(new Coordinate((gap.From.X + gap.To.X) / 2, (gap.From.Y + gap.To.Y) / 2));
        Assert.False(union.Covers(middle));
    }

    [Fact]
    public void Building_in_parallel_gives_the_same_items_as_building_one_after_the_other()
    {
        var tracks = Enumerable.Range(0, 12).Select(i => (Id: Guid.NewGuid(), Analysis: Analyze(Fixture(i)))).ToList();
        var sequential = tracks.Select(t => CoverageItems.Build(t.Id, t.Analysis, BucketSeconds)).ToList();

        var parallel = new IReadOnlyList<EngineItem>[tracks.Count];
        Parallel.For(0, tracks.Count, new ParallelOptions { MaxDegreeOfParallelism = 8 },
            i => parallel[i] = CoverageItems.Build(tracks[i].Id, tracks[i].Analysis, BucketSeconds));

        for (var i = 0; i < tracks.Count; i++)
        {
            Assert.Equal(sequential[i].Count, parallel[i].Count);
            for (var k = 0; k < sequential[i].Count; k++)
            {
                Assert.True(SameItem(sequential[i][k], parallel[i][k]));
                Assert.True(sequential[i][k].Geometry.EqualsExact(parallel[i][k].Geometry));
            }
        }
    }
}
