using static Sar.Coverage.Engine.Tests.TestData;

namespace Sar.Coverage.Engine.Tests;

/// <summary>One group of tests per acceptance criterion of S3-04 (#91).</summary>
public class CoverageAcceptanceTests
{
    // AC 1: FR-601 AC 3.
    [Theory]
    [InlineData(500, 20)]
    [InlineData(1000, 10)]
    [InlineData(300, 40)]
    public void Ac1_a_straight_track_covers_length_times_width_plus_end_caps(double lengthM, double widthM)
    {
        var history = History(new CoverageSettingsEntry(T0.AddHours(-1), Defaults with { SweepWidthM = widthM }));
        var steps = (int)(lengthM / 5);
        var items = Items(Walk(steps + 1), history);

        var expected = (lengthM * widthM) + Disc(widthM);
        Assert.InRange(UnionArea(items) / expected, 0.99, 1.01);
    }

    [Fact]
    public void Ac1_a_north_south_track_is_also_within_one_percent()
    {
        var points = Enumerable.Range(0, 101).Select(i => Point(i * 4, 0, i * 5.0, seq: i)).ToList();
        var items = Items(points);
        Assert.InRange(UnionArea(items) / ((500 * 20) + Disc(20)), 0.99, 1.01);
    }

    // AC 2: FR-601 AC 2.
    [Fact]
    public void Ac2_points_outside_the_collection_windows_produce_no_coverage()
    {
        var points = Walk(61); // 240 s, 300 m
        var windows = new[] { new CollectionWindow(T0.AddSeconds(100), T0.AddSeconds(200)) };

        var analysis = Analyze(points, windows: windows);
        var inside = analysis.Points.Where(p => p.Status != PointStatus.OutsideWindow).ToList();
        Assert.All(analysis.Points.Where(p => p.DeviceTime < T0.AddSeconds(100) || p.DeviceTime >= T0.AddSeconds(200)),
            p => Assert.Equal(PointStatus.OutsideWindow, p.Status));
        Assert.Equal(25, inside.Count); // 100 s .. 196 s, every 4 s

        var area = UnionArea(CoverageItems.Build(Participation, analysis, BucketSeconds));
        var length = 24 * 5.0; // 24 segments between 25 points
        Assert.InRange(area / ((length * 20) + Disc(20)), 0.99, 1.01);
    }

    [Fact]
    public void Ac2_no_window_at_all_means_no_coverage_and_no_items()
    {
        var items = Items(Walk(20), windows: []);
        Assert.Empty(items);
    }

    [Fact]
    public void Ac2_the_window_end_is_exclusive_and_a_closed_window_stops_coverage()
    {
        var windows = new[] { new CollectionWindow(T0, T0.AddSeconds(8)) };
        var analysis = Analyze(Walk(5), windows: windows); // 0, 4, 8, 12, 16 s
        Assert.Equal(
            [PointStatus.Used, PointStatus.Used, PointStatus.OutsideWindow, PointStatus.OutsideWindow, PointStatus.OutsideWindow],
            analysis.Points.Select(p => p.Status));
    }

    // AC 3: FR-603 AC 1 and AC 2.
    [Fact]
    public void Ac3_accuracy_worse_than_the_rejection_threshold_adds_no_coverage()
    {
        var clean = Walk(21);
        var withBad = clean.Concat([Point(40, 50, 900, accuracyM: 80, seq: 100)]).ToList();

        var analysis = Analyze(withBad);
        Assert.Equal(PointStatus.ExcludedAccuracy, analysis.Points.Single(p => p.Input.Seq == 100).Status);
        Assert.True(SameItems(Items(clean), Items(withBad)));
    }

    [Fact]
    public void Ac3_accuracy_exactly_at_the_threshold_is_kept()
    {
        var analysis = Analyze([Point(0, 0, 0, accuracyM: 50)]);
        Assert.Equal(PointStatus.Used, analysis.Points[0].Status);
    }

    [Fact]
    public void Ac3_a_single_impossible_jump_adds_no_coverage_and_is_flagged()
    {
        var before = Walk(11, startSeconds: 0);                    // 0..40 s, east 0..50
        var jump = Point(44, 6000, 6000, seq: 100);                // 8 km in 4 s
        var after = Walk(11, startSeconds: 48, startEast: 55);     // continues
        var all = before.Concat([jump]).Concat(after).ToList();

        var analysis = Analyze(all);
        Assert.Equal(PointStatus.ExcludedJump, analysis.Points.Single(p => p.Input.Seq == 100).Status);
        Assert.DoesNotContain(analysis.Segments, s => s.From.Input.Seq == 100 || s.To.Input.Seq == 100);
        Assert.True(SameItems(Items(before.Concat(after)), Items(all)));
    }

    [Fact]
    public void Ac3_a_permanent_relocation_is_not_a_jump_when_later_points_follow()
    {
        var a = Point(0, 0, 0, seq: 1);
        var b = Point(10, 8000, 0, seq: 2);   // far away, but the track continues from here
        var c = Point(14, 8005, 0, seq: 3);
        var analysis = Analyze([a, b, c]);
        Assert.Equal(PointStatus.Used, analysis.Points.Single(p => p.Input.Seq == 2).Status);
        Assert.Equal(SegmentStatus.Gap, analysis.Points.Single(p => p.Input.Seq == 2).SegmentFromPrevious);
    }

    [Fact]
    public void Ac3_a_trailing_far_point_is_a_jump_until_the_next_point_arrives()
    {
        var a = Point(0, 0, 0, seq: 1);
        var b = Point(10, 8000, 0, seq: 2);
        Assert.Equal(PointStatus.ExcludedJump, Analyze([a, b]).Points[1].Status);
        Assert.Equal(PointStatus.Used, Analyze([a, b, Point(14, 8005, 0, seq: 3)]).Points[1].Status);
    }

    // AC 4: FR-604 AC 1.
    [Fact]
    public void Ac4_a_vehicle_speed_segment_adds_no_coverage_and_is_flagged()
    {
        var walk = Walk(11);
        var drive = Enumerable.Range(1, 11).Select(i => Point(40 + (i * 4), 50 + (i * 80), 0, seq: 100 + i)).ToList(); // 20 m/s
        var analysis = Analyze(walk.Concat(drive));

        Assert.Equal(SegmentStatus.OverFootSpeed, analysis.Points.Single(p => p.Input.Seq == 101).SegmentFromPrevious);
        Assert.All(analysis.Segments.Where(s => s.To.Input.Seq >= 101), s => Assert.NotEqual(SegmentStatus.Coverage, s.Status));

        var area = UnionArea(CoverageItems.Build(Participation, analysis, BucketSeconds));
        // Only the walked 50 m are covered, nothing along the drive and no discs at the driving points (ADR-0020 rule 1).
        Assert.InRange(area / ((50 * 20) + Disc(20)), 0.99, 1.01);
    }

    [Fact]
    public void Ac4_the_on_foot_threshold_is_inclusive_of_the_limit()
    {
        // 10 km/h = 2.7778 m/s: 11 m in 4 s is below, 12 m in 4 s is above.
        Assert.Equal(SegmentStatus.Coverage, Analyze([Point(0, 0, 0, seq: 1), Point(4, 11, 0, seq: 2)]).Points[1].SegmentFromPrevious);
        Assert.Equal(SegmentStatus.OverFootSpeed, Analyze([Point(0, 0, 0, seq: 1), Point(4, 12, 0, seq: 2)]).Points[1].SegmentFromPrevious);
    }

    // AC 5: FR-605.
    [Fact]
    public void Ac5_low_accuracy_points_produce_items_of_quality_low_accuracy()
    {
        var points = Enumerable.Range(0, 21).Select(i => Point(i * 4, i * 5.0, 0, accuracyM: 30, lowAccuracy: true, seq: i)).ToList();
        var items = Items(points);
        Assert.NotEmpty(items);
        Assert.All(items, i => Assert.Equal(CoverageQuality.LowAccuracy, i.Quality));
        Assert.InRange(UnionArea(items) / ((100 * 20) + Disc(20)), 0.99, 1.01);
    }

    [Fact]
    public void Ac5_a_segment_with_one_low_accuracy_end_is_low_accuracy()
    {
        var points = new[] { Point(0, 0, 0, seq: 1), Point(4, 5, 0, accuracyM: 30, lowAccuracy: true, seq: 2), Point(8, 10, 0, seq: 3) };
        var segments = Analyze(points).Segments;
        Assert.All(segments, s => Assert.Equal(CoverageQuality.LowAccuracy, s.Quality));
    }

    [Fact]
    public void Ac5_normal_and_low_accuracy_coverage_in_one_bucket_are_two_items()
    {
        var points = new[]
        {
            Point(0, 0, 0, seq: 1), Point(4, 5, 0, seq: 2), Point(8, 10, 0, seq: 3),
            Point(12, 15, 0, accuracyM: 30, lowAccuracy: true, seq: 4), Point(16, 20, 0, accuracyM: 30, lowAccuracy: true, seq: 5),
        };
        var items = Items(points);
        Assert.Contains(items, i => i.Quality == CoverageQuality.Normal);
        Assert.Contains(items, i => i.Quality == CoverageQuality.LowAccuracy);
        Assert.Equal(items.Count, items.Select(i => i.ItemId).Distinct().Count());
    }

    // AC 6: FR-606 AC 1.
    [Fact]
    public void Ac6_two_reports_ten_minutes_apart_produce_no_coverage_between_them()
    {
        var a = Point(0, 0, 0, seq: 1);
        var b = Point(600, 60, 0, seq: 2);   // 60 m apart, 10 minutes apart: slow, but a gap in time
        var analysis = Analyze([a, b]);

        Assert.Equal(SegmentStatus.Gap, analysis.Points[1].SegmentFromPrevious);
        var items = CoverageItems.Build(Participation, analysis, BucketSeconds);

        // Exactly two separate discs: no strip joins them.
        Assert.Equal(2, items.Count);
        Assert.InRange(UnionArea(items) / (2 * Disc(20)), 0.99, 1.0);
        var middle = Projection.Forward(At(30, 0).Lat, At(30, 0).Lon);
        var point = new NetTopologySuite.Geometries.GeometryFactory().CreatePoint(new NetTopologySuite.Geometries.Coordinate(middle.X, middle.Y));
        Assert.All(items, i => Assert.False(i.Geometry.Contains(point)));
    }

    [Fact]
    public void Ac6_a_gap_by_distance_is_not_bridged_either()
    {
        var analysis = Analyze([Point(0, 0, 0, seq: 1), Point(60, 150, 0, seq: 2)]); // 150 m in 60 s: slow enough, too far
        Assert.Equal(SegmentStatus.Gap, analysis.Points[1].SegmentFromPrevious);
    }

    [Fact]
    public void Ac6_isolated_points_still_show_where_the_searcher_was()
    {
        var items = Items([Point(0, 0, 0, seq: 1), Point(600, 500, 0, seq: 2)]);
        Assert.Equal(2, items.Count);
        Assert.All(items, i => Assert.InRange(i.Geometry.Area / Disc(20), 0.99, 1.01));
    }

    // AC 7: FR-612 AC 1.
    [Fact]
    public void Ac7_a_settings_change_applies_only_to_segments_starting_after_effective_from()
    {
        var change = T0.AddSeconds(100);
        var history = History(
            new CoverageSettingsEntry(T0.AddHours(-1), Defaults with { SweepWidthM = 20 }),
            new CoverageSettingsEntry(change, Defaults with { SweepWidthM = 40 }));

        var analysis = Analyze(Walk(51, stepM: 4, stepSeconds: 4), history); // 0..200 s
        Assert.All(analysis.Segments.Where(s => s.From.DeviceTime < change), s => Assert.Equal(20, s.SweepWidthM));
        Assert.All(analysis.Segments.Where(s => s.From.DeviceTime >= change), s => Assert.Equal(40, s.SweepWidthM));

        var items = CoverageItems.Build(Participation, analysis, BucketSeconds);
        Assert.Contains(items, i => i.SweepWidthM == 40);

        // The earlier coverage is unchanged compared with a run without the change.
        var untouched = Items(Walk(51, stepM: 4, stepSeconds: 4).Where(p => p.DeviceTime < change));
        var firstHalf = CoverageItems.Build(Participation, TrackAnalyzer.Analyze(Walk(51, 4, 4).Where(p => p.DeviceTime < change), OpenWindow, history, Projection), BucketSeconds);
        Assert.True(SameItems(untouched, firstHalf));
    }

    [Fact]
    public void Ac7_a_changed_threshold_applies_to_later_segments_only()
    {
        var change = T0.AddSeconds(40);
        var history = History(
            new CoverageSettingsEntry(T0.AddHours(-1), Defaults with { OnFootSpeedThresholdKmh = 20 }),
            new CoverageSettingsEntry(change, Defaults with { OnFootSpeedThresholdKmh = 5 }));
        // 4 m/s = 14.4 km/h all along: on foot under the first setting, too fast under the second.
        var points = Enumerable.Range(0, 21).Select(i => Point(i * 4, i * 16.0, 0, seq: i)).ToList();
        var segments = Analyze(points, history).Segments;
        Assert.All(segments.Where(s => s.From.DeviceTime < change), s => Assert.Equal(SegmentStatus.Coverage, s.Status));
        Assert.All(segments.Where(s => s.From.DeviceTime >= change), s => Assert.Equal(SegmentStatus.OverFootSpeed, s.Status));
    }

    // AC 9: FR-602 AC 1.
    [Fact]
    public void Ac9_items_have_type_area_and_depth_thorough()
    {
        var items = Items(Walk(30));
        Assert.NotEmpty(items);
        Assert.All(items, i =>
        {
            Assert.Equal("area", i.Type);
            Assert.Equal("thorough", i.Depth);
        });
    }

    // Item shape rules (ADR-0018 rule 6).
    [Fact]
    public void A_single_kept_point_produces_a_disc_of_half_the_sweep_width()
    {
        var items = Items([Point(0, 0, 0)]);
        var item = Assert.Single(items);
        Assert.InRange(item.Geometry.Area / Disc(20), 0.99, 1.0);
        Assert.Equal(item.FromTime, item.ToTime);
    }

    [Fact]
    public void A_walk_across_a_bucket_boundary_is_split_by_segment_start_time()
    {
        var items = Items(Walk(100, stepM: 2, stepSeconds: 4)); // 0..396 s
        Assert.Equal(2, items.Count);
        Assert.Equal(items[0].BucketStart.AddSeconds(300), items[1].BucketStart);
        Assert.InRange(UnionArea(items) / ((198 * 20) + Disc(20)), 0.99, 1.01);
    }

    [Fact]
    public void Geometry_converts_to_wgs84_longitude_latitude()
    {
        var item = Items([Point(0, 0, 0)]).Single();
        var geographic = CoverageItems.ToWgs84(item.Geometry, Projection);
        var center = geographic.Centroid;
        Assert.Equal(OriginLon, center.X, 6);
        Assert.Equal(OriginLat, center.Y, 6);
        Assert.NotSame(item.Geometry, geographic);
    }

    [Fact]
    public void Equal_times_and_empty_input_are_handled()
    {
        Assert.Empty(Analyze([]).Points);
        var same = Analyze([Point(0, 0, 0, seq: 1), Point(0, 0, 0, seq: 2)]);
        Assert.All(same.Points, p => Assert.True(p.IsKept));
        Assert.Empty(CoverageItems.Build(Participation, Analyze([]), BucketSeconds));
    }

    private static bool SameItems(IReadOnlyList<EngineItem> a, IReadOnlyList<EngineItem> b) =>
        a.Count == b.Count && a.Zip(b).All(pair => SameItem(pair.First, pair.Second));
}
