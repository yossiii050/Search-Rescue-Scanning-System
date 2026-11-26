using Microsoft.Extensions.Time.Testing;
using Sar.Contracts;

namespace Sar.Simulator.Core.Tests;

public sealed class LaneSweepAndScenarioInjectionTests
{
    private static readonly DateTimeOffset BaseTime = new(2026, 11, 26, 8, 0, 0, TimeSpan.Zero);
    private static readonly Guid ParticipationId = Guid.Parse("8e4f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a10");
    private static readonly GeoPoint NegevCenter = new(31.0107, 34.9506);

    private readonly LocationBatchSchemaValidator _validator = new();

    private (SimulatedLocationSource Source, ScenarioInjectionMovementModel Injections, FakeTimeProvider Clock, ContractValidatingTelemetryHandler Handler) CreateHarness(
        long seed,
        int searcherIndex = 0,
        int searcherCount = 4,
        double laneSpacingMeters = 20.0,
        ISearchArea? area = null)
    {
        var clock = new FakeTimeProvider(BaseTime);
        var handler = new ContractValidatingTelemetryHandler(_validator, clock);
        var http = new HttpClient(handler) { BaseAddress = new Uri("http://telemetry.local/") };
        var client = new TelemetryClient(http);

        var rootRandom = new SeededRandomSource(seed);
        var movementRandom = rootRandom.Fork();
        var sourceRandom = rootRandom.Fork();

        var searchArea = area ?? new CircularSearchArea(NegevCenter, 300.0);
        var laneSweep = new LaneSweepMovementModel(
            searchArea,
            movementRandom,
            new LaneSweepOptions
            {
                SearcherIndex = searcherIndex,
                SearcherCount = searcherCount,
                LaneSpacingMeters = laneSpacingMeters,
            });
        var injections = new ScenarioInjectionMovementModel(laneSweep);

        var options = new SimulatedSourceOptions
        {
            ParticipationId = ParticipationId,
            SourceId = $"sim-lane-{searcherIndex:000}",
            SamplingInterval = TimeSpan.FromSeconds(2),
            UploadInterval = TimeSpan.FromSeconds(6),
        };

        var source = new SimulatedLocationSource(options, injections, client, sourceRandom, clock);
        return (source, injections, clock, handler);
    }

    [Fact]
    public async Task Same_seed_configuration_and_injection_schedule_produce_identical_report_sequences()
    {
        // AC 1 (NFR-1105 AC 1): Same seed, configuration, and injection schedule produce identical report sequences.
        async Task<(List<LocationReport> Reports, List<string> RawBatches)> RunScheduledAsync(long seed)
        {
            var (source, injections, clock, handler) = CreateHarness(seed, searcherIndex: 1, searcherCount: 5, laneSpacingMeters: 20.0);

            for (var tick = 0; tick < 30; tick++)
            {
                if (tick == 5)
                {
                    injections.InjectDegradeAccuracy(35.0, TimeSpan.FromSeconds(6));
                }

                if (tick == 12)
                {
                    injections.InjectSpeedBurst(40.0, TimeSpan.FromSeconds(4));
                }

                if (tick == 20)
                {
                    injections.InjectJump(500.0);
                }

                source.Sample();
                if ((tick + 1) % 3 == 0)
                {
                    await source.FlushAsync();
                }

                clock.Advance(TimeSpan.FromSeconds(2));
            }

            await source.FlushAsync();
            Assert.Empty(handler.SchemaErrors);

            var reports = handler.RecordedBatches.SelectMany(b => b.Batch.Reports).ToList();
            var raw = handler.RecordedBatches.Select(b => b.RawJson).ToList();
            return (reports, raw);
        }

        var first = await RunScheduledAsync(seed: 20261126L);
        var second = await RunScheduledAsync(seed: 20261126L);
        var differentSeed = await RunScheduledAsync(seed: 20261127L);

        Assert.Equal(30, first.Reports.Count);
        Assert.Equal(first.RawBatches, second.RawBatches);
        Assert.Equal(first.Reports, second.Reports);
        Assert.NotEqual(first.Reports, differentSeed.Reports);
    }

    [Fact]
    public void Lanes_stay_inside_each_searchers_strip_and_are_spaced_as_configured()
    {
        // AC 2: Lanes stay inside the searcher's strip and are spaced as configured.
        var area = new CircularSearchArea(NegevCenter, 400.0);
        const int searcherCount = 4;
        const double laneSpacingM = 25.0;

        var models = Enumerable.Range(0, searcherCount)
            .Select(index => new LaneSweepMovementModel(
                area,
                new SeededRandomSource(100 + index),
                new LaneSweepOptions
                {
                    SearcherIndex = index,
                    SearcherCount = searcherCount,
                    LaneSpacingMeters = laneSpacingM,
                }))
            .ToArray();

        for (var i = 0; i < searcherCount; i++)
        {
            var model = models[i];
            if (i > 0)
            {
                // Strips partition the area without overlap.
                Assert.Equal(models[i - 1].StripMaxEastMeters, model.StripMinEastMeters, precision: 6);
            }

            Assert.True(model.LaneEastCoordinatesMeters.Count >= 2);
            for (var lane = 0; lane < model.LaneEastCoordinatesMeters.Count; lane++)
            {
                var x = model.LaneEastCoordinatesMeters[lane];
                Assert.InRange(x, model.StripMinEastMeters, model.StripMaxEastMeters);
                if (lane > 0)
                {
                    var spacing = x - model.LaneEastCoordinatesMeters[lane - 1];
                    Assert.Equal(laneSpacingM, spacing, precision: 6);
                }
            }

            Assert.True(area.Contains(model.Current.Position));
            var initialLocal = model.ProjectToLocalMeters(model.Current.Position);
            Assert.InRange(initialLocal.EastMeters, model.StripMinEastMeters - 1e-4, model.StripMaxEastMeters + 1e-4);

            for (var step = 0; step < 600; step++)
            {
                var sample = model.Advance(TimeSpan.FromSeconds(2));
                Assert.True(area.Contains(sample.Position), $"Searcher {i} step {step} left the search area.");
                var (eastMeters, _) = model.ProjectToLocalMeters(sample.Position);
                Assert.InRange(eastMeters, model.StripMinEastMeters - 1e-4, model.StripMaxEastMeters + 1e-4);
                Assert.InRange(sample.SpeedMps, 0.0, 1.5001);
            }
        }
    }

    [Fact]
    public void Default_lane_spacing_matches_incident_sweep_width_and_supports_bounding_box_and_polygon_areas()
    {
        var defaultOptions = new LaneSweepOptions();
        Assert.Equal(20.0, defaultOptions.LaneSpacingMeters);

        var box = new BoundingBoxSearchArea(31.005, 31.015, 34.945, 34.955);
        var boxModel = new LaneSweepMovementModel(box, new SeededRandomSource(501), new LaneSweepOptions { SearcherIndex = 1, SearcherCount = 3 });
        for (var i = 0; i < 150; i++)
        {
            var sample = boxModel.Advance(TimeSpan.FromSeconds(2));
            Assert.True(box.Contains(sample.Position));
            var (east, _) = boxModel.ProjectToLocalMeters(sample.Position);
            Assert.InRange(east, boxModel.StripMinEastMeters - 1e-4, boxModel.StripMaxEastMeters + 1e-4);
        }

        var polygon = new PolygonSearchArea(
        [
            new GeoPoint(31.005, 34.945),
            new GeoPoint(31.015, 34.945),
            new GeoPoint(31.015, 34.955),
            new GeoPoint(31.005, 34.955),
        ]);
        var polyModel = new LaneSweepMovementModel(polygon, new SeededRandomSource(502), new LaneSweepOptions { SearcherIndex = 0, SearcherCount = 2 });
        for (var i = 0; i < 150; i++)
        {
            var sample = polyModel.Advance(TimeSpan.FromSeconds(2));
            Assert.True(polygon.Contains(sample.Position));
        }
    }

    [Fact]
    public async Task Speed_burst_injection_produces_requested_speed_only_for_requested_duration_and_validates_schema()
    {
        // AC 3 & AC 4: speed-burst produces reports with requested speed only for requested duration; batches validate against telemetry.v1.yaml.
        var (source, injections, clock, handler) = CreateHarness(seed: 901L);

        // 2 normal reports (t = 0s, 2s)
        var r0 = source.Sample();
        clock.Advance(TimeSpan.FromSeconds(2));
        var r1 = source.Sample();
        Assert.InRange(r0.SpeedMps!.Value, 1.2, 1.5);
        Assert.InRange(r1.SpeedMps!.Value, 0.0, 1.55);

        // Inject speed burst: 36 km/h (= 10 m/s) for 6 seconds (covers steps at t = 4s, 6s, 8s).
        injections.InjectSpeedBurst(speedKmh: 36.0, duration: TimeSpan.FromSeconds(6));

        clock.Advance(TimeSpan.FromSeconds(2));
        var b1 = source.Sample(); // 2s of burst elapsed (4s remaining)
        clock.Advance(TimeSpan.FromSeconds(2));
        var b2 = source.Sample(); // 4s of burst elapsed (2s remaining)
        clock.Advance(TimeSpan.FromSeconds(2));
        var b3 = source.Sample(); // 6s of burst elapsed (0s remaining)

        Assert.Equal(10.0, b1.SpeedMps!.Value, precision: 5);
        Assert.Equal(10.0, b2.SpeedMps!.Value, precision: 5);
        Assert.Equal(10.0, b3.SpeedMps!.Value, precision: 5);

        // Next report after burst duration expires returns to walking speed (<= 1.5 m/s).
        clock.Advance(TimeSpan.FromSeconds(2));
        var after1 = source.Sample();
        clock.Advance(TimeSpan.FromSeconds(2));
        var after2 = source.Sample();

        Assert.InRange(after1.SpeedMps!.Value, 0.0, 1.55);
        Assert.InRange(after2.SpeedMps!.Value, 0.0, 1.55);

        await source.FlushAsync();
        Assert.Empty(handler.SchemaErrors);
    }

    [Fact]
    public async Task Degrade_accuracy_injection_produces_requested_accuracy_only_for_requested_duration_and_validates_schema()
    {
        // AC 3 & AC 4: degrade-accuracy produces reports with requested accuracy only for requested duration.
        var (source, injections, clock, handler) = CreateHarness(seed: 902L);

        var normalBefore = source.Sample();
        Assert.InRange(normalBefore.HorizontalAccuracyM, 3.0, 8.0);

        // Inject degraded accuracy of 80 m for 4 seconds (2 samples at 2s interval).
        injections.InjectDegradeAccuracy(accuracyMeters: 80.0, duration: TimeSpan.FromSeconds(4));

        clock.Advance(TimeSpan.FromSeconds(2));
        var d1 = source.Sample();
        clock.Advance(TimeSpan.FromSeconds(2));
        var d2 = source.Sample();

        Assert.Equal(80.0, d1.HorizontalAccuracyM, precision: 6);
        Assert.Equal(80.0, d2.HorizontalAccuracyM, precision: 6);

        // Next sample after 4s duration returns to normal accuracy [3, 8] m.
        clock.Advance(TimeSpan.FromSeconds(2));
        var normalAfter = source.Sample();
        Assert.InRange(normalAfter.HorizontalAccuracyM, 3.0, 8.0);

        await source.FlushAsync();
        Assert.Empty(handler.SchemaErrors);
    }

    [Fact]
    public async Task Jump_injection_displaces_single_report_by_requested_distance_and_resumes_track()
    {
        // AC 3 & AC 4: jump produces a single report displaced by requested distanceM and then resumes the normal track.
        var (source, injections, clock, handler) = CreateHarness(seed: 903L);

        var p0 = source.Sample();
        clock.Advance(TimeSpan.FromSeconds(2));
        var p1 = source.Sample();

        var stepBefore = GeoMath.DistanceMeters(new GeoPoint(p0.Lat, p0.Lon), new GeoPoint(p1.Lat, p1.Lon));
        Assert.InRange(stepBefore, 1.0, 4.0);

        // Inject a 450 m jump.
        injections.InjectJump(distanceMeters: 450.0);

        clock.Advance(TimeSpan.FromSeconds(2));
        var jumped = source.Sample();

        clock.Advance(TimeSpan.FromSeconds(2));
        var resumed = source.Sample();

        var jumpDisplacementFromPrev = GeoMath.DistanceMeters(new GeoPoint(p1.Lat, p1.Lon), new GeoPoint(jumped.Lat, jumped.Lon));
        var jumpDisplacementToNext = GeoMath.DistanceMeters(new GeoPoint(jumped.Lat, jumped.Lon), new GeoPoint(resumed.Lat, resumed.Lon));
        var normalTrackDistance = GeoMath.DistanceMeters(new GeoPoint(p1.Lat, p1.Lon), new GeoPoint(resumed.Lat, resumed.Lon));

        // The jumped point is ~450 m away from the underlying track on both sides, while p1 -> resumed is ~5 m (2 walking steps).
        Assert.InRange(jumpDisplacementFromPrev, 445.0, 456.0);
        Assert.InRange(jumpDisplacementToNext, 444.0, 456.0);
        Assert.InRange(normalTrackDistance, 2.0, 8.0);

        await source.FlushAsync();
        Assert.Empty(handler.SchemaErrors);
    }

    [Fact]
    public void Negative_cases_reject_invalid_lane_sweep_options_and_injection_arguments()
    {
        var area = new CircularSearchArea(NegevCenter, 100.0);
        var random = new SeededRandomSource(1);

        Assert.Throws<ArgumentOutOfRangeException>(() => new LaneSweepMovementModel(
            area,
            random,
            new LaneSweepOptions { SearcherCount = 0 }));

        Assert.Throws<ArgumentOutOfRangeException>(() => new LaneSweepMovementModel(
            area,
            random,
            new LaneSweepOptions { SearcherIndex = -1, SearcherCount = 2 }));

        Assert.Throws<ArgumentOutOfRangeException>(() => new LaneSweepMovementModel(
            area,
            random,
            new LaneSweepOptions { SearcherIndex = 2, SearcherCount = 2 }));

        Assert.Throws<ArgumentOutOfRangeException>(() => new LaneSweepMovementModel(
            area,
            random,
            new LaneSweepOptions { LaneSpacingMeters = 0.0 }));

        Assert.Throws<ArgumentOutOfRangeException>(() => new LaneSweepMovementModel(
            area,
            random,
            new LaneSweepOptions { MinSpeedMps = 0.0 }));

        Assert.Throws<ArgumentOutOfRangeException>(() => new LaneSweepMovementModel(
            area,
            random,
            new LaneSweepOptions { MinSpeedMps = 2.0, MaxSpeedMps = 1.0 }));

        Assert.Throws<ArgumentOutOfRangeException>(() => new LaneSweepMovementModel(
            area,
            random,
            new LaneSweepOptions { HorizontalAccuracyMinM = 0.0 }));

        Assert.Throws<ArgumentOutOfRangeException>(() => new LaneSweepMovementModel(
            area,
            random,
            new LaneSweepOptions { HorizontalAccuracyMinM = 10.0, HorizontalAccuracyMaxM = 5.0 }));

        var validLaneSweep = new LaneSweepMovementModel(area, random);
        Assert.Throws<ArgumentOutOfRangeException>(() => validLaneSweep.Advance(TimeSpan.FromSeconds(-1)));

        var injections = new ScenarioInjectionMovementModel(validLaneSweep);
        Assert.Throws<ArgumentOutOfRangeException>(() => injections.Advance(TimeSpan.FromSeconds(-1)));
        Assert.Throws<ArgumentOutOfRangeException>(() => injections.InjectSpeedBurst(0.0, TimeSpan.FromSeconds(5)));
        Assert.Throws<ArgumentOutOfRangeException>(() => injections.InjectSpeedBurst(30.0, TimeSpan.Zero));
        Assert.Throws<ArgumentOutOfRangeException>(() => injections.InjectJump(0.0));
        Assert.Throws<ArgumentOutOfRangeException>(() => injections.InjectJump(-10.0));
        Assert.Throws<ArgumentOutOfRangeException>(() => injections.InjectDegradeAccuracy(0.0, TimeSpan.FromSeconds(5)));
        Assert.Throws<ArgumentOutOfRangeException>(() => injections.InjectDegradeAccuracy(25.0, TimeSpan.FromSeconds(-1)));
    }
}
