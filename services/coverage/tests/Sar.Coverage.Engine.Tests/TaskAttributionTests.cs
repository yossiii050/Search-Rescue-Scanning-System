using NetTopologySuite.Geometries;

namespace Sar.Coverage.Engine.Tests;

/// <summary>S6-06 (#221): task sweep width, attribution at the segment start, and per-task statistics (ADR-0024 rule 17; FR-601 AC 1, FR-612, FR-313 AC 2, FR-608, FR-410 AC 2).</summary>
public sealed class TaskAttributionTests
{
    private static readonly Guid Team1 = new("11111111-1111-4111-8111-111111111111");
    private static readonly Guid Team2 = new("22222222-2222-4222-8222-222222222222");
    private static readonly Guid Task1 = new("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    private static readonly Guid Task2 = new("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    private static readonly GeometryFactory Factory = new();

    private static TrackAnalysis Analyze(IEnumerable<TrackPointInput> points, Func<DateTimeOffset, Attribution>? attribution) =>
        TrackAnalyzer.Analyze(points, TestData.OpenWindow, TestData.History(), TestData.Projection, attribution);

    private static Polygon Square(double minX, double minY, double maxX, double maxY) =>
        Factory.CreatePolygon([new Coordinate(minX, minY), new Coordinate(maxX, minY), new Coordinate(maxX, maxY), new Coordinate(minX, maxY), new Coordinate(minX, minY)]);

    [Fact]
    public void A_segment_uses_the_task_sweep_width_in_effect_at_its_start_and_the_incident_default_before()
    {
        // 16 segments of 5 m, 4 s each: the task starts at t = 32 s with width 40; the segment that starts at 28 s still has the default width 20.
        var points = TestData.Walk(17, stepM: 5, stepSeconds: 4);
        Attribution Attribute(DateTimeOffset time) => time >= TestData.T0.AddSeconds(32) ? new Attribution(Team1, Task1, 40) : Attribution.None;

        var analysis = Analyze(points, Attribute);

        foreach (var segment in analysis.Segments)
        {
            var expected = segment.From.DeviceTime >= TestData.T0.AddSeconds(32) ? 40 : 20; // FR-601 AC 1, FR-612 AC 1
            Assert.Equal(expected, segment.SweepWidthM);
        }
    }

    [Fact]
    public void A_task_sweep_width_change_applies_only_to_segments_that_start_after_it()
    {
        var points = TestData.Walk(17, stepM: 5, stepSeconds: 4);
        Attribution Attribute(DateTimeOffset time) => new(Team1, Task1, time >= TestData.T0.AddSeconds(40) ? 10 : 30);

        var analysis = Analyze(points, Attribute);

        Assert.All(analysis.Segments, s => Assert.Equal(s.From.DeviceTime >= TestData.T0.AddSeconds(40) ? 10 : 30, s.SweepWidthM));
    }

    [Fact]
    public void Items_carry_the_team_and_task_of_the_segment_start_and_a_later_move_changes_no_recorded_item()
    {
        var points = TestData.Walk(17, stepM: 5, stepSeconds: 4);
        var moveAt = TestData.T0.AddSeconds(40);
        Attribution Before(DateTimeOffset time) => new(Team1, Task1, null);
        Attribution AfterMove(DateTimeOffset time) => time >= moveAt ? new Attribution(Team2, Task2, null) : new Attribution(Team1, Task1, null);

        var unmoved = CoverageItems.Build(TestData.Participation, Analyze(points, Before), TestData.BucketSeconds);
        var moved = CoverageItems.Build(TestData.Participation, Analyze(points, AfterMove), TestData.BucketSeconds);

        Assert.All(unmoved, i => Assert.Equal((Team1, Task1), (i.TeamId, i.TaskId)));
        var early = moved.Where(i => i.TeamId == Team1 && i.TaskId == Task1).ToList();
        var late = moved.Where(i => i.TeamId == Team2 && i.TaskId == Task2).ToList();
        Assert.NotEmpty(early);
        Assert.NotEmpty(late); // the same bucket holds two items, one per attribution
        Assert.Equal(moved.Count, early.Count + late.Count);
        Assert.Equal(2, moved.Select(i => i.ItemId).Distinct().Count());
        Assert.All(early, i => Assert.True(i.ToTime <= moveAt.AddSeconds(4))); // what was swept before the move keeps its attribution (FR-313 AC 2)
        Assert.All(late, i => Assert.True(i.FromTime >= moveAt));
    }

    [Fact]
    public void Without_any_attribution_item_ids_are_unchanged_from_ADR_0018()
    {
        var points = TestData.Walk(17);
        var items = CoverageItems.Build(TestData.Participation, Analyze(points, null), TestData.BucketSeconds);

        Assert.All(items, i => Assert.Equal(ItemIds.ForItem(i.ParticipationId, i.BucketStart, i.Quality), i.ItemId));
        Assert.All(items, i => Assert.Null(i.TaskId));
        Assert.NotEqual(ItemIds.ForItem(TestData.Participation, TestData.T0, "normal"), ItemIds.ForItem(TestData.Participation, TestData.T0, "normal", Team1, Task1));
    }

    private static (CoverageAggregate Aggregate, IReadOnlyList<EngineItem> Items) TwoWalkersOnOneLine()
    {
        var searchArea = SearchArea.Circle(TestData.Projection, TestData.OriginLat, TestData.OriginLon, 500);
        var aggregate = new CoverageAggregate(searchArea);
        var first = CoverageItems.Build(Guid.NewGuid(), Analyze(TestData.Walk(17, 5, 4, startEast: 10, north: 50), null), TestData.BucketSeconds);
        var second = CoverageItems.Build(Guid.NewGuid(), Analyze(TestData.Walk(17, 5, 4, startEast: 10, north: 50), null), TestData.BucketSeconds);
        aggregate.Apply(first.Concat(second), []);
        return (aggregate, [.. first, .. second]);
    }

    [Fact]
    public void Task_statistics_count_overlap_once_and_match_a_hand_computed_fixture()
    {
        // One walker line from x = 10 to x = 90 at y = 50, width 20: a capsule of 80 * 20 + pi * 10^2 = 1914.16 m2, fully inside the task square [0,100]^2.
        var (aggregate, _) = TwoWalkersOnOneLine();

        var stats = aggregate.StatisticsWithin(Square(0, 0, 100, 100));

        var expectedPct = (80 * 20) + (Math.PI * 100);
        Assert.InRange(stats.CoveredPct, (expectedPct / 100.0) * 0.98, expectedPct / 100.0 * 1.001); // FR-608: two walkers, one capsule
        Assert.Equal(0, stats.LowAccuracySharePct);
    }

    [Fact]
    public void A_re_tasked_area_changes_the_denominator_and_never_the_recorded_items()
    {
        var (aggregate, items) = TwoWalkersOnOneLine();
        var before = items.Select(i => (i.ItemId, i.Geometry.Area)).ToList();

        var small = aggregate.StatisticsWithin(Square(0, 0, 100, 100));
        var large = aggregate.StatisticsWithin(Square(0, 0, 200, 100)); // the area was doubled (FR-410 AC 2)

        Assert.InRange(large.CoveredPct, (small.CoveredPct / 2.0) * 0.999, (small.CoveredPct / 2.0) * 1.001);
        Assert.Equal(before.Count, aggregate.Items.Count); // the recorded items are untouched; only the denominator differs
    }

    [Fact]
    public void A_task_area_that_nobody_swept_has_zero_statistics_and_an_empty_area_does_not_fail()
    {
        var (aggregate, _) = TwoWalkersOnOneLine();

        Assert.Equal(0, aggregate.StatisticsWithin(Square(300, 300, 400, 400)).CoveredPct);
        Assert.Equal(0, aggregate.StatisticsWithin(Factory.CreatePolygon()).CoveredPct);
    }
}
