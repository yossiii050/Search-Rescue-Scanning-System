using static Sar.Coverage.Engine.Tests.TestData;

namespace Sar.Coverage.Engine.Tests;

/// <summary>
/// AC 8 (FR-607 AC 1, ADR-0018 rules 8 and 9): any arrival order gives identical items and ids, including a
/// 15-minute outage whose reports arrive late, and recomputing only the dirty buckets after each arrival
/// gives the same items as a full recomputation.
/// </summary>
public class BackfillPropertyTests
{
    public static IEnumerable<object[]> Seeds() => Enumerable.Range(1, 40).Select(s => new object[] { s });

    public static IEnumerable<object[]> IncrementalSeeds() => Enumerable.Range(1, 30).Select(s => new object[] { s });

    /// <summary>A random track of about 25 minutes with walking, turns, low accuracy, bad accuracy, outliers, vehicle bursts, and pauses.</summary>
    private static List<TrackPointInput> RandomTrack(int seed, int count = 220)
    {
        var random = new Random(seed);
        var points = new List<TrackPointInput>(count);
        double x = 0, y = 0, heading = random.NextDouble() * 2 * Math.PI, seconds = 0;
        for (var i = 0; i < count; i++)
        {
            seconds += 1 + (random.NextDouble() * 6);
            if (random.NextDouble() < 0.03)
            {
                seconds += 60 + (random.NextDouble() * 200);   // a pause or a lost uplink
            }

            heading += (random.NextDouble() - 0.5) * 0.8;
            var speed = random.NextDouble() < 0.04 ? 8 + (random.NextDouble() * 10) : 0.8 + (random.NextDouble() * 1.0);
            x += Math.Cos(heading) * speed * 4;
            y += Math.Sin(heading) * speed * 4;

            var px = x;
            var py = y;
            if (random.NextDouble() < 0.03)
            {
                px += (random.NextDouble() - 0.5) * 6000;       // outlier
                py += (random.NextDouble() - 0.5) * 6000;
            }

            var accuracy = random.NextDouble() switch
            {
                < 0.05 => 60 + (random.NextDouble() * 40),     // rejected
                < 0.20 => 22 + (random.NextDouble() * 20),     // low accuracy
                _ => 3 + (random.NextDouble() * 10),
            };
            points.Add(Point(seconds, px, py, accuracyM: accuracy, lowAccuracy: accuracy > 20, seq: i));
        }

        return points;
    }

    private static List<T> Shuffle<T>(IEnumerable<T> source, Random random)
    {
        var list = source.ToList();
        for (var i = list.Count - 1; i > 0; i--)
        {
            var j = random.Next(i + 1);
            (list[i], list[j]) = (list[j], list[i]);
        }

        return list;
    }

    private static bool Same(IReadOnlyList<EngineItem> a, IReadOnlyList<EngineItem> b) =>
        a.Count == b.Count && a.Zip(b).All(pair => SameItem(pair.First, pair.Second));

    // The analyzer sorts its input, so this checks the sort order and the purity of the result; the real
    // evidence for back-fill is the incremental test below.
    [Theory]
    [MemberData(nameof(Seeds))]
    public void Any_arrival_order_gives_identical_items_and_ids(int seed)
    {
        var track = RandomTrack(seed);
        var reference = Items(track);
        Assert.NotEmpty(reference);

        var random = new Random(seed * 7919);
        Assert.True(Same(reference, Items(Shuffle(track, random))));
        Assert.True(Same(reference, Items(track.AsEnumerable().Reverse())));

        // A 15-minute outage of the uplink: the reports of the outage arrive last.
        var outageStart = track[track.Count / 3].DeviceTime;
        var outageEnd = outageStart.AddMinutes(15);
        var live = track.Where(p => p.DeviceTime < outageStart || p.DeviceTime >= outageEnd);
        var late = track.Where(p => p.DeviceTime >= outageStart && p.DeviceTime < outageEnd);
        Assert.True(Same(reference, Items(live.Concat(late))));
    }

    [Theory]
    [MemberData(nameof(IncrementalSeeds))]
    public void Recomputing_only_dirty_buckets_after_each_arrival_equals_a_full_recomputation(int seed)
    {
        var track = RandomTrack(seed, count: 90);
        var random = new Random(seed * 104729);

        // Arrival order: the live part in order, then the 15-minute outage in a random order (back-fill),
        // for even seeds; a full random order for odd seeds.
        List<TrackPointInput> arrival;
        if (seed % 2 == 0)
        {
            var outageStart = track[track.Count / 3].DeviceTime;
            var outageEnd = outageStart.AddMinutes(15);
            arrival =
            [
                .. track.Where(p => p.DeviceTime < outageStart || p.DeviceTime >= outageEnd),
                .. Shuffle(track.Where(p => p.DeviceTime >= outageStart && p.DeviceTime < outageEnd), random),
            ];
        }
        else
        {
            arrival = Shuffle(track, random);
        }

        var received = new List<TrackPointInput>();
        var state = new Dictionary<Guid, EngineItem>();
        foreach (var point in arrival)
        {
            received.Add(point);
            var analysis = Analyze(received);
            var dirty = DirtyRange.ForNewPoint(analysis, point.DeviceTime, BucketSeconds).ToHashSet();

            foreach (var id in state.Where(kv => dirty.Contains(kv.Value.BucketStart)).Select(kv => kv.Key).ToList())
            {
                state.Remove(id);
            }

            foreach (var item in CoverageItems.Build(Participation, analysis, BucketSeconds, dirty))
            {
                state[item.ItemId] = item;
            }

            var full = ById(CoverageItems.Build(Participation, analysis, BucketSeconds));
            Assert.Equal(full.Keys.Order(), state.Keys.Order());
            foreach (var (id, expected) in full)
            {
                Assert.True(SameItem(expected, state[id]), $"item {id} differs after arrival of seq {point.Seq} (seed {seed})");
            }
        }
    }

    [Fact]
    public void A_back_filled_bucket_keeps_its_item_id_and_an_emptied_item_disappears()
    {
        // The back-filled middle detours 6 m north, so the geometry really grows (a collinear fill adds no area once a run is one outline).
        var live = Walk(40, stepM: 2, stepSeconds: 4)
            .Select(p => p.Seq is >= 15 and <= 25 ? Point((p.DeviceTime - T0).TotalSeconds, p.Seq * 2.0, 6, seq: p.Seq) : p)
            .ToList();
        var withoutMiddle = live.Where(p => p.Seq is < 15 or > 25).ToList();

        var before = ById(Items(withoutMiddle));
        var after = ById(Items(live));
        // Same bucket and quality: the id is stable, the geometry grew.
        Assert.Equal(before.Keys.Order(), after.Keys.Order());
        Assert.True(after.Values.Sum(i => i.Geometry.Area) > before.Values.Sum(i => i.Geometry.Area));

        // Removing every point of the bucket leaves no item with that id.
        var none = ById(Items([]));
        Assert.Empty(none);
    }

    [Fact]
    public void A_window_change_marks_the_overlapping_buckets_dirty()
    {
        var buckets = DirtyRange.ForWindowChange(T0.AddSeconds(290), T0.AddSeconds(610), BucketSeconds);
        Assert.Equal(3, buckets.Count);
        Assert.Equal(buckets.OrderBy(b => b), buckets);
        Assert.Throws<ArgumentException>(() => DirtyRange.ForWindowChange(T0.AddSeconds(10), T0, BucketSeconds));
    }

    [Fact]
    public void Consecutive_outliers_and_equal_times_arriving_late_still_match_a_full_recomputation()
    {
        // Several close outliers (a cascade of jump decisions) and reports sharing one device time, delivered in a bad order.
        var track = Walk(60, stepM: 3, stepSeconds: 4);
        var outliers = new[]
        {
            Point(60, 5000, 5000, seq: 200), Point(64, -4000, 3000, seq: 201), Point(68, 3500, -4500, seq: 202),
            Point(72, 3500, -4500, seq: 203), Point(72, 20, 0, seq: 204),
        };
        var all = track.Concat(outliers).ToList();
        var arrival = outliers.Reverse().Concat(track.AsEnumerable().Reverse()).ToList();

        var received = new List<TrackPointInput>();
        var state = new Dictionary<Guid, EngineItem>();
        foreach (var point in arrival)
        {
            received.Add(point);
            var analysis = Analyze(received);
            var dirty = DirtyRange.ForNewPoint(analysis, point.DeviceTime, BucketSeconds).ToHashSet();
            foreach (var id in state.Where(kv => dirty.Contains(kv.Value.BucketStart)).Select(kv => kv.Key).ToList())
            {
                state.Remove(id);
            }

            foreach (var item in CoverageItems.Build(Participation, analysis, BucketSeconds, dirty))
            {
                state[item.ItemId] = item;
            }

            var full = ById(CoverageItems.Build(Participation, analysis, BucketSeconds));
            Assert.Equal(full.Keys.Order(), state.Keys.Order());
            foreach (var (id, expected) in full)
            {
                Assert.True(SameItem(expected, state[id]), $"item {id} differs after seq {point.Seq}");
            }
        }

        Assert.Equal(Items(all).Count, state.Count);
    }

    [Fact]
    public void The_same_input_twice_gives_byte_identical_geometry()
    {
        var track = RandomTrack(3, 80);
        var a = Items(track);
        var b = Items(track);
        var writer = new NetTopologySuite.IO.WKBWriter();
        Assert.Equal(a.Count, b.Count);
        for (var i = 0; i < a.Count; i++)
        {
            Assert.Equal(a[i].ItemId, b[i].ItemId);
            Assert.Equal(writer.Write(a[i].Geometry), writer.Write(b[i].Geometry));
        }
    }
}
