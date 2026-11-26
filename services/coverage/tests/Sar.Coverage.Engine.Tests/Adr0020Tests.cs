using static Sar.Coverage.Engine.Tests.TestData;

namespace Sar.Coverage.Engine.Tests;

/// <summary>ADR-0020 (task S4-00): no discs next to over-foot-speed segments; segments across collection windows are gaps.</summary>
public class Adr0020Tests
{
    // AC 1: FR-604 AC 1. 40 km/h = 11.11 m/s, a report every 0.5 s = 5.56 m apart.
    [Fact]
    public void A_track_at_40_kmh_with_reports_every_half_second_produces_no_coverage()
    {
        var points = Enumerable.Range(0, 240).Select(i => Point(i * 0.5, i * (40000.0 / 3600 * 0.5), 0, seq: i)).ToList();

        var analysis = Analyze(points);
        Assert.All(analysis.Segments, s => Assert.Equal(SegmentStatus.OverFootSpeed, s.Status));
        Assert.Empty(Items(points));
    }

    // AC 2: ADR-0020 rule 1.
    [Fact]
    public void A_stationary_searcher_still_gets_a_disc()
    {
        var points = Enumerable.Range(0, 5).Select(i => Point(i * 4, 0, 0, seq: i)).ToList();

        var items = Items(points);
        Assert.Single(items);
        Assert.InRange(items[0].Geometry.Area / Disc(20), 0.99, 1.01);
    }

    [Fact]
    public void A_sparse_searcher_whose_neighbors_are_gaps_still_gets_discs()
    {
        var items = Items([Point(0, 0, 0, seq: 1), Point(600, 500, 0, seq: 2), Point(1200, 1000, 0, seq: 3)]);

        Assert.Equal(3, items.Count);
    }

    [Fact]
    public void A_point_between_a_gap_and_a_vehicle_speed_segment_gets_no_disc()
    {
        // Point 2 has a gap before it and an over-foot-speed segment after it (ADR-0020 rule 1).
        var analysis = Analyze([Point(0, 0, 0, seq: 1), Point(600, 500, 0, seq: 2), Point(604, 580, 0, seq: 3)]);

        Assert.Equal(SegmentStatus.Gap, analysis.Points.Single(p => p.Input.Seq == 2).SegmentFromPrevious);
        Assert.Equal(SegmentStatus.OverFootSpeed, analysis.Points.Single(p => p.Input.Seq == 3).SegmentFromPrevious);
        var items = CoverageItems.Build(Participation, analysis, BucketSeconds);
        // Only the first point (before the gap) keeps its disc.
        Assert.Equal(1, items.Count(i => i.Geometry.Area > 0));
        Assert.InRange(UnionArea(items) / Disc(20), 0.99, 1.01);
    }

    // AC 3: ADR-0020 rule 2, FR-601 AC 2.
    [Fact]
    public void A_window_that_closes_and_reopens_inside_the_gap_time_produces_no_coverage_across_the_closed_period()
    {
        var windows = new[]
        {
            new CollectionWindow(T0.AddSeconds(-10), T0.AddSeconds(20)),
            new CollectionWindow(T0.AddSeconds(40), null),
        };
        // A walk at 1.25 m/s: points 16 s apart in time and 20 m in space, across the closed period 20..40 s.
        var points = Walk(15); // every 4 s, 5 m: 0..56 s

        var analysis = Analyze(points, windows: windows);
        var lastBefore = analysis.Points.Where(p => p.IsKept && p.DeviceTime < T0.AddSeconds(20)).Max(p => p.DeviceTime);
        var firstAfter = analysis.Points.Where(p => p.IsKept && p.DeviceTime >= T0.AddSeconds(40)).Min(p => p.DeviceTime);
        Assert.True((firstAfter - lastBefore).TotalSeconds <= 120);

        var across = analysis.Points.Single(p => p.DeviceTime == firstAfter);
        Assert.Equal(SegmentStatus.Gap, across.SegmentFromPrevious);

        var area = UnionArea(CoverageItems.Build(Participation, analysis, BucketSeconds));
        // Covered: 0..16 s (4 segments, 20 m) and 40..56 s (4 segments, 20 m): two strips, nothing across the closed period.
        var expected = 2 * ((20 * 20) + Disc(20));
        Assert.InRange(area / expected, 0.99, 1.01);
    }

    [Fact]
    public void A_segment_inside_one_window_is_not_a_gap()
    {
        var analysis = Analyze(Walk(15));

        Assert.All(analysis.Segments, s => Assert.Equal(SegmentStatus.Coverage, s.Status));
    }
}
