namespace Sar.Simulator.Core.Tests;

public sealed class RandomWalkMovementModelTests
{
    private static readonly GeoPoint NegevCenter = new(31.0107, 34.9506);

    [Fact]
    public void Same_seed_and_options_produce_identical_movement_sequence()
    {
        var area = new CircularSearchArea(NegevCenter, 300.0);
        var options = new RandomWalkOptions { MinSpeedMps = 0.9, MaxSpeedMps = 1.5 };

        var first = new RandomWalkMovementModel(area, new SeededRandomSource(42), options);
        var second = new RandomWalkMovementModel(area, new SeededRandomSource(42), options);

        Assert.Equal(first.Current, second.Current);

        for (var step = 0; step < 200; step++)
        {
            var a = first.Advance(TimeSpan.FromSeconds(2));
            var b = second.Advance(TimeSpan.FromSeconds(2));
            Assert.Equal(a, b);
        }
    }

    [Fact]
    public void Positions_stay_inside_circular_area_across_long_walk()
    {
        var area = new CircularSearchArea(NegevCenter, 120.0);
        var model = new RandomWalkMovementModel(
            area,
            new SeededRandomSource(1001),
            new RandomWalkOptions { MinSpeedMps = 1.0, MaxSpeedMps = 2.0 });

        Assert.True(area.Contains(model.Current.Position));

        for (var step = 0; step < 2_000; step++)
        {
            var sample = model.Advance(TimeSpan.FromSeconds(2));
            Assert.True(area.Contains(sample.Position), $"Step {step} escaped circular area: ({sample.Position.Lat}, {sample.Position.Lon}).");
            Assert.InRange(sample.HeadingDeg, 0.0, 360.0);
            Assert.InRange(sample.SpeedMps, 0.0, 2.0001);
            Assert.True(sample.HorizontalAccuracyM > 0.0);
        }
    }

    [Fact]
    public void Positions_stay_inside_bounding_box_area_across_long_walk()
    {
        var area = new BoundingBoxSearchArea(31.008, 31.012, 34.948, 34.952);
        var model = new RandomWalkMovementModel(area, new SeededRandomSource(2002));

        Assert.True(area.Contains(model.Current.Position));

        for (var step = 0; step < 2_000; step++)
        {
            var sample = model.Advance(TimeSpan.FromSeconds(3));
            Assert.True(area.Contains(sample.Position), $"Step {step} escaped bounding box.");
        }
    }

    [Fact]
    public void Positions_stay_inside_concave_polygon_area_across_long_walk()
    {
        var area = new PolygonSearchArea(
        [
            new GeoPoint(31.000, 34.950),
            new GeoPoint(31.005, 34.950),
            new GeoPoint(31.005, 34.9515),
            new GeoPoint(31.0015, 34.9515),
            new GeoPoint(31.0015, 34.955),
            new GeoPoint(31.000, 34.955),
        ]);
        var model = new RandomWalkMovementModel(area, new SeededRandomSource(3003));

        Assert.True(area.Contains(model.Current.Position));

        for (var step = 0; step < 2_000; step++)
        {
            var sample = model.Advance(TimeSpan.FromSeconds(2));
            Assert.True(area.Contains(sample.Position), $"Step {step} escaped concave polygon.");
        }
    }

    [Fact]
    public void Positions_stay_inside_tiny_area_even_when_step_exceeds_area_diameter()
    {
        // Radius 2m, walking 1.5 m/s over a 30s interval (45m requested step >> 4m diameter).
        var area = new CircularSearchArea(NegevCenter, 2.0);
        var model = new RandomWalkMovementModel(
            area,
            new SeededRandomSource(4004),
            new RandomWalkOptions { MinSpeedMps = 1.5, MaxSpeedMps = 1.5 });

        for (var step = 0; step < 100; step++)
        {
            var sample = model.Advance(TimeSpan.FromSeconds(30));
            Assert.True(area.Contains(sample.Position), $"Step {step} escaped tiny area.");
        }
    }

    [Fact]
    public void Rejects_start_position_outside_area_and_invalid_options()
    {
        var area = new CircularSearchArea(NegevCenter, 100.0);

        Assert.Throws<ArgumentOutOfRangeException>(() => new RandomWalkMovementModel(
            area,
            new SeededRandomSource(1),
            new RandomWalkOptions { StartPosition = new GeoPoint(32.0, 35.0) }));

        Assert.Throws<ArgumentOutOfRangeException>(() => new RandomWalkMovementModel(
            area,
            new SeededRandomSource(1),
            new RandomWalkOptions { MinSpeedMps = 2.0, MaxSpeedMps = 1.0 }));

        Assert.Throws<ArgumentOutOfRangeException>(() => new RandomWalkMovementModel(
            area,
            new SeededRandomSource(1),
            new RandomWalkOptions { HorizontalAccuracyMinM = 0.0 }));
    }

    [Fact]
    public void Advance_rejects_negative_elapsed_time_and_handles_zero_elapsed()
    {
        var area = new CircularSearchArea(NegevCenter, 200.0);
        var model = new RandomWalkMovementModel(area, new SeededRandomSource(5));
        var initial = model.Current;

        Assert.Throws<ArgumentOutOfRangeException>(() => model.Advance(TimeSpan.FromSeconds(-1)));
        Assert.Equal(initial, model.Advance(TimeSpan.Zero));
    }
}
