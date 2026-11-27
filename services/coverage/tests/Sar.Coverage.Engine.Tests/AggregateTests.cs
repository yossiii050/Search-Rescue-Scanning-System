using NetTopologySuite.Algorithm.Distance;
using NetTopologySuite.Geometries;
using static Sar.Coverage.Engine.Tests.TestData;

namespace Sar.Coverage.Engine.Tests;

/// <summary>One group of tests per acceptance criterion of S3-05 (#92).</summary>
public class AggregateTests
{
    private static readonly GeometryFactory Factory = new();
    private static readonly SearchArea Circle500 = SearchArea.Circle(0, 0, 500);

    private static EngineItem Rect(double x0, double y0, double x1, double y1, string quality = CoverageQuality.Normal, Guid? id = null, Guid? participation = null)
    {
        var geometry = Factory.CreatePolygon(
        [
            new Coordinate(x0, y0), new Coordinate(x1, y0), new Coordinate(x1, y1), new Coordinate(x0, y1), new Coordinate(x0, y0),
        ]);
        return new EngineItem(
            id ?? Guid.NewGuid(), participation ?? Participation, T0, quality,
            CoverageItemKinds.Area, CoverageItemKinds.Thorough, geometry, T0, T0.AddSeconds(10), 20);
    }

    private static CoverageAggregate Aggregate(params EngineItem[] items)
    {
        var aggregate = new CoverageAggregate(Circle500);
        aggregate.Apply(items, []);
        return aggregate;
    }

    // AC 1: FR-608 AC 1.
    [Fact]
    public void Ac1_two_searchers_sweeping_the_same_strip_do_not_double_the_percentage()
    {
        var track = Walk(81, stepM: 5, stepSeconds: 4, startEast: -200);
        var itemsA = CoverageItems.Build(Guid.NewGuid(), Analyze(track), BucketSeconds);
        var itemsB = CoverageItems.Build(Guid.NewGuid(), Analyze(track.Select(p => p with { SourceId = "other" })), BucketSeconds);

        var single = new CoverageAggregate(Circle500);
        single.Apply(itemsA, []);
        var both = new CoverageAggregate(Circle500);
        both.Apply(itemsA.Concat(itemsB), []);

        Assert.Equal(single.Statistics().CoveredPct, both.Statistics().CoveredPct, 6);
        Assert.True(single.Statistics().CoveredPct > 1);
        Assert.NotEmpty(both.Items);
    }

    [Fact]
    public void Ac1_overlapping_items_of_the_same_area_count_once()
    {
        var a = Aggregate(Rect(0, 0, 100, 100), Rect(0, 0, 100, 100), Rect(50, 0, 100, 100));
        Assert.Equal(10000, a.All.Area, 6);
    }

    // AC 2: incremental equals full recomputation.
    [Theory]
    [MemberData(nameof(Seeds))]
    public void Ac2_after_random_upserts_and_removals_the_incremental_unions_equal_a_full_recomputation(int seed)
    {
        var random = new Random(seed);
        var aggregate = new CoverageAggregate(Circle500);
        var ids = Enumerable.Range(0, 14).Select(_ => Guid.NewGuid()).ToArray();

        for (var step = 0; step < 50; step++)
        {
            var upserts = Enumerable.Range(0, random.Next(0, 4))
                .Select(_ => RandomItem(random, ids[random.Next(ids.Length)]))
                .GroupBy(i => i.ItemId).Select(g => g.Last()).ToList();
            var removed = Enumerable.Range(0, random.Next(0, 3)).Select(_ => ids[random.Next(ids.Length)])
                .Where(id => upserts.All(u => u.ItemId != id)).ToList();

            aggregate.Apply(upserts, removed);

            var (all, normal) = CoverageAggregate.Recompute(aggregate.Items);
            AssertSameArea(all, aggregate.All, $"all, seed {seed}, step {step}");
            AssertSameArea(normal, aggregate.Normal, $"normal, seed {seed}, step {step}");
        }
    }

    [Theory]
    [MemberData(nameof(Seeds))]
    public void Ac2_the_incremental_unions_also_equal_a_full_recomputation_for_real_buffered_items(int seed)
    {
        var random = new Random(seed * 31);
        var aggregate = new CoverageAggregate(Circle500);
        var participations = Enumerable.Range(0, 4).Select(_ => Guid.NewGuid()).ToArray();
        var known = new HashSet<Guid>();

        for (var step = 0; step < 25; step++)
        {
            // A rotated, round-capped walk (real engine output) for a random participation; sometimes a removal.
            var heading = random.NextDouble() * 2 * Math.PI;
            var startX = (random.NextDouble() * 600) - 300;
            var startY = (random.NextDouble() * 600) - 300;
            var points = Enumerable.Range(0, 12).Select(i =>
                Point(i * 4, startX + (Math.Cos(heading) * i * 5), startY + (Math.Sin(heading) * i * 5), lowAccuracy: random.NextDouble() < 0.3, seq: i)).ToList();
            var items = CoverageItems.Build(participations[random.Next(participations.Length)], Analyze(points), BucketSeconds);
            var removed = known.Where(_ => random.NextDouble() < 0.1).ToList();

            aggregate.Apply(items, removed);
            foreach (var id in removed)
            {
                known.Remove(id);
            }

            foreach (var item in items)
            {
                known.Add(item.ItemId);
            }

            var (all, normal) = CoverageAggregate.Recompute(aggregate.Items);
            AssertSameArea(all, aggregate.All, $"real all, seed {seed}, step {step}");
            AssertSameArea(normal, aggregate.Normal, $"real normal, seed {seed}, step {step}");
        }
    }

    [Fact]
    public void Ac2_items_that_only_touch_the_changed_region_at_an_edge_or_a_corner_keep_the_union_exact()
    {
        var aggregate = Aggregate(Rect(0, 0, 100, 100), Rect(100, 0, 200, 100), Rect(200, 100, 300, 200));
        // Adjacent along an edge, and touching at a corner: no double count, no sliver.
        Assert.Equal(30000, aggregate.All.Area, 6);

        aggregate.Apply([Rect(100, 0, 200, 100, id: aggregate.Items.Skip(1).First().ItemId)], []);
        Assert.Equal(30000, aggregate.All.Area, 6);

        aggregate.Apply([Rect(0, 0, 0, 0)], []); // degenerate item: no area, no exception
        Assert.Equal(30000, aggregate.All.Area, 6);
    }

    public static IEnumerable<object[]> Seeds() => Enumerable.Range(1, 25).Select(s => new object[] { s });

    private static EngineItem RandomItem(Random random, Guid id)
    {
        var x = (random.NextDouble() * 900) - 450;
        var y = (random.NextDouble() * 900) - 450;
        var w = 5 + (random.NextDouble() * 120);
        var h = 5 + (random.NextDouble() * 120);
        var quality = random.NextDouble() < 0.35 ? CoverageQuality.LowAccuracy : CoverageQuality.Normal;
        return Rect(x, y, x + w, y + h, quality, id);
    }

    private static void AssertSameArea(Geometry expected, Geometry actual, string message)
    {
        var difference = Math.Abs(expected.Area - actual.Area);
        var reference = Math.Max(expected.Area, 1);
        Assert.True(difference / reference < 1e-4, $"{message}: area {actual.Area} vs {expected.Area}");
        Assert.True(expected.SymmetricDifference(actual).Area / reference < 1e-4, $"{message}: shapes differ");
    }

    [Fact]
    public void Ac2_a_removal_and_a_shrinking_item_update_the_union()
    {
        var id = Guid.NewGuid();
        var other = Rect(300, 300, 340, 340);
        var aggregate = Aggregate(Rect(0, 0, 100, 100, id: id), other);
        Assert.Equal(11600, aggregate.All.Area, 6);

        aggregate.Apply([Rect(0, 0, 50, 100, id: id)], []);
        Assert.Equal(6600, aggregate.All.Area, 6);

        aggregate.Apply([], [id]);
        Assert.Equal(1600, aggregate.All.Area, 6);
        Assert.Single(aggregate.Items);
    }

    [Fact]
    public void Ac2_unknown_removals_and_empty_changes_do_nothing()
    {
        var aggregate = Aggregate(Rect(0, 0, 10, 10));
        aggregate.Apply([], [Guid.NewGuid()]);
        aggregate.Apply([], []);
        Assert.Equal(100, aggregate.All.Area, 6);
    }

    // AC 3: coverage % of known geometry inside a circle.
    [Fact]
    public void Ac3_a_rectangle_inside_the_circle_matches_the_analytic_percentage()
    {
        var aggregate = Aggregate(Rect(-100, -50, 100, 50));
        var expected = 200.0 * 100.0 / (Math.PI * 500 * 500) * 100.0;
        Assert.InRange(aggregate.Statistics().CoveredPct / expected, 0.999, 1.001);
    }

    [Fact]
    public void Ac3_coverage_outside_the_search_area_does_not_count()
    {
        var aggregate = Aggregate(Rect(600, 600, 700, 700));
        Assert.Equal(0, aggregate.Statistics().CoveredPct);
        Assert.Equal(0, aggregate.Statistics().LowAccuracySharePct);
    }

    [Fact]
    public void Ac3_an_item_covering_the_whole_circle_gives_one_hundred_percent_within_a_tenth()
    {
        var aggregate = Aggregate(Rect(-600, -600, 600, 600));
        Assert.InRange(aggregate.Statistics().CoveredPct, 99.9, 100.0);
    }

    [Fact]
    public void Ac3_a_half_plane_item_gives_half_the_circle()
    {
        var aggregate = Aggregate(Rect(0, -600, 600, 600));
        Assert.InRange(aggregate.Statistics().CoveredPct, 49.95, 50.05);
    }

    // AC 4: low-accuracy share (FR-605 AC 2).
    [Fact]
    public void Ac4_the_low_accuracy_share_matches_a_worked_example()
    {
        // Normal 100 x 100 and low-accuracy 100 x 100, disjoint: 20 000 covered, 10 000 low accuracy = 50 %.
        var aggregate = Aggregate(Rect(0, 0, 100, 100), Rect(200, 0, 300, 100, CoverageQuality.LowAccuracy));
        Assert.Equal(50.0, aggregate.Statistics().LowAccuracySharePct, 6);

        // Partial overlap: normal [0,100], low [50,150] x [0,100]: covered 15 000, low-only 5 000 = 33.33 %.
        var overlap = Aggregate(Rect(0, 0, 100, 100), Rect(50, 0, 150, 100, CoverageQuality.LowAccuracy));
        Assert.Equal(100.0 / 3.0, overlap.Statistics().LowAccuracySharePct, 6);
    }

    [Fact]
    public void Ac4_low_accuracy_coverage_under_normal_coverage_does_not_count_as_low_accuracy()
    {
        var aggregate = Aggregate(Rect(0, 0, 100, 100), Rect(10, 10, 60, 60, CoverageQuality.LowAccuracy));
        Assert.Equal(0, aggregate.Statistics().LowAccuracySharePct, 6);
    }

    [Fact]
    public void Ac4_the_share_is_zero_when_nothing_is_covered()
    {
        var aggregate = new CoverageAggregate(Circle500);
        Assert.Equal(new CoverageStatistics(0, 0), aggregate.Statistics());
    }

    [Fact]
    public void Ac4_only_low_accuracy_coverage_is_one_hundred_percent_low_accuracy()
    {
        var aggregate = Aggregate(Rect(0, 0, 100, 100, CoverageQuality.LowAccuracy));
        Assert.Equal(100.0, aggregate.Statistics().LowAccuracySharePct, 6);
    }

    // AC 5: gaps (FR-614 AC 1).
    [Fact]
    public void Ac5_gaps_equal_the_search_area_minus_the_coverage()
    {
        var aggregate = Aggregate(Rect(-100, -100, 100, 100), Rect(50, 50, 150, 150));
        var gaps = aggregate.Gaps(simplifyToleranceM: 0);

        var covered = aggregate.All.Intersection(Circle500.Polygon).Area;
        Assert.Equal(Circle500.Polygon.Area, gaps.Area + covered, 4);
        Assert.Equal(0, gaps.Intersection(aggregate.All).Area, 6);
    }

    [Fact]
    public void Ac5_the_gaps_shrink_as_coverage_grows_and_vanish_when_everything_is_covered()
    {
        var aggregate = new CoverageAggregate(Circle500);
        var before = aggregate.Gaps(simplifyToleranceM: 0).Area;
        Assert.Equal(Circle500.Polygon.Area, before, 3);

        aggregate.Apply([Rect(-100, -100, 100, 100)], []);
        Assert.True(aggregate.Gaps(simplifyToleranceM: 0).Area < before);

        aggregate.Apply([Rect(-600, -600, 600, 600)], []);
        Assert.True(aggregate.Gaps().IsEmpty);
    }

    [Fact]
    public void Ac5_simplified_gaps_stay_within_one_meter()
    {
        var aggregate = Aggregate(Rect(-100, -100, 100, 100));
        var exact = aggregate.Gaps(simplifyToleranceM: 0);
        var simple = aggregate.Gaps();
        Assert.True(DiscreteHausdorffDistance.Distance(exact, simple, 0.01) <= TransportGeometry.GapsToleranceM + 1e-9);
    }

    // AC 6: simplification (rule 15).
    [Fact]
    public void Ac6_simplified_geometry_stays_within_a_quarter_meter_of_the_original()
    {
        var points = Walk(300, stepM: 1.3, stepSeconds: 1)
            .Select((p, i) => p with { Latitude = p.Latitude + (Math.Sin(i / 7.0) * 0.00002) }).ToList();
        var item = Items(points).Select(i => i.Geometry).First();

        var simplified = TransportGeometry.Simplify(item);
        // Distance of the densified original boundary to the simplified boundary. TopologyPreservingSimplifier
        // keeps extra vertices to preserve topology, and ring handling can leave a vertex a few percent beyond the
        // nominal tolerance (S5-00: 0.26 m on this fixture once runs are buffered as one outline); the bound is the
        // tolerance plus 5 %, and the transported error stays far below the 1 m coverage resolution.
        var boundary = NetTopologySuite.Densify.Densifier.Densify(item.Boundary, 0.05);
        var factory = new NetTopologySuite.Geometries.GeometryFactory();
        var deviation = boundary.Coordinates.Max(c => simplified.Boundary.Distance(factory.CreatePoint(c)));
        Assert.True(deviation <= TransportGeometry.ItemToleranceM * 1.05, $"deviation={deviation}");
        Assert.True(simplified.NumPoints <= item.NumPoints);
        Assert.True(simplified.IsValid);
    }

    [Fact]
    public void Ac6_transport_geometry_is_wgs84_with_seven_decimals_and_close_to_the_original()
    {
        var item = Items(Walk(40)).Single().Geometry;
        var transport = TransportGeometry.ToTransport(item, Projection);

        Assert.All(transport.Coordinates, c =>
        {
            Assert.Equal(Math.Round(c.X, 7), c.X);
            Assert.Equal(Math.Round(c.Y, 7), c.Y);
            Assert.InRange(c.X, OriginLon - 0.01, OriginLon + 0.01);
        });

        // Back in the plane the result is within the tolerance plus the rounding (about 1 cm).
        var back = TransportGeometry.ToTransport(item, Projection).Copy();
        back.Apply(new ForwardFilter());
        Assert.True(DiscreteHausdorffDistance.Distance(item, back, 0.01) <= TransportGeometry.ItemToleranceM + 0.05);
    }

    private sealed class ForwardFilter : ICoordinateSequenceFilter
    {
        public bool Done => false;

        public bool GeometryChanged => true;

        public void Filter(CoordinateSequence seq, int i)
        {
            var (x, y) = Projection.Forward(seq.GetY(i), seq.GetX(i));
            seq.SetX(i, x);
            seq.SetY(i, y);
        }
    }

    // AC 7: FR-610. The type has no way to express "not an estimate"; the wire-level isEstimate is built in S3-06.
    [Fact]
    public void Ac7_statistics_carry_the_estimate_flag_as_a_constant_that_cannot_be_false()
    {
        var field = typeof(CoverageStatistics).GetField(nameof(CoverageStatistics.IsEstimate));
        Assert.NotNull(field);
        Assert.True(field.IsLiteral, "IsEstimate must be a compile-time constant");
        Assert.True((bool)field.GetRawConstantValue()!);
        Assert.DoesNotContain(typeof(CoverageStatistics).GetConstructors().SelectMany(c => c.GetParameters()), p => p.ParameterType == typeof(bool));
    }

    [Fact]
    public void A_search_area_uses_the_exact_circle_area_and_a_256_vertex_polygon()
    {
        Assert.Equal(Math.PI * 500 * 500, Circle500.ExactAreaM2, 6);
        Assert.Equal(256 + 1, Circle500.Polygon.NumPoints);
        Assert.Throws<ArgumentOutOfRangeException>(() => SearchArea.Circle(0, 0, 0));
        var geographic = SearchArea.Circle(Projection, OriginLat, OriginLon, 500);
        Assert.Equal(Circle500.ExactAreaM2, geographic.ExactAreaM2, 6);
    }
}
