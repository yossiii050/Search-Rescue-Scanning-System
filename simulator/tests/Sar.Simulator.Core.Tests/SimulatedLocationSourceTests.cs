using System.Net;
using Microsoft.Extensions.Time.Testing;
using Sar.Contracts;

namespace Sar.Simulator.Core.Tests;

public sealed class SimulatedLocationSourceTests
{
    private static readonly DateTimeOffset BaseTime = new(2026, 11, 25, 8, 0, 0, TimeSpan.Zero);
    private static readonly Guid ParticipationId = Guid.Parse("7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02");
    private static readonly GeoPoint SearchCenter = new(31.0107, 34.9506);

    private readonly LocationBatchSchemaValidator _validator = new();

    private (SimulatedLocationSource Source, FakeTimeProvider Clock, ContractValidatingTelemetryHandler Handler) CreateHarness(
        long seed,
        ISearchArea? area = null,
        SimulatedSourceOptions? sourceOptions = null,
        RandomWalkOptions? walkOptions = null,
        IMovementModel? customMovement = null)
    {
        var clock = new FakeTimeProvider(BaseTime);
        var handler = new ContractValidatingTelemetryHandler(_validator, clock);
        var http = new HttpClient(handler) { BaseAddress = new Uri("http://telemetry.local/") };
        var client = new TelemetryClient(http);

        var rootRandom = new SeededRandomSource(seed);
        var movementRandom = rootRandom.Fork();
        var sourceRandom = rootRandom.Fork();

        var searchArea = area ?? new CircularSearchArea(SearchCenter, 250.0);
        var movement = customMovement ?? new RandomWalkMovementModel(searchArea, movementRandom, walkOptions);
        var options = sourceOptions ?? new SimulatedSourceOptions
        {
            ParticipationId = ParticipationId,
            SourceId = "sim-0001",
            SamplingInterval = TimeSpan.FromSeconds(2),
            UploadInterval = TimeSpan.FromSeconds(6),
        };

        var source = new SimulatedLocationSource(options, movement, client, sourceRandom, clock);
        return (source, clock, handler);
    }

    private static async Task RunWithFakeClockAsync(
        FakeTimeProvider clock,
        Task runTask,
        TimeSpan totalDuration,
        TimeSpan step)
    {
        var elapsed = TimeSpan.Zero;
        while (elapsed < totalDuration && !runTask.IsCompleted)
        {
            clock.Advance(step);
            elapsed += step;
            await Task.Yield();
        }

        await runTask;
    }

    [Fact]
    public async Task Same_seed_and_configuration_produce_identical_report_sequences_and_batches()
    {
        // AC 1 (NFR-1105 AC 1): two runs with the same seed and configuration produce identical report sequences.
        var (sourceA, clockA, handlerA) = CreateHarness(seed: 20261125L);
        var (sourceB, clockB, handlerB) = CreateHarness(seed: 20261125L);

        var runA = sourceA.RunForAsync(TimeSpan.FromSeconds(30));
        var runB = sourceB.RunForAsync(TimeSpan.FromSeconds(30));

        await RunWithFakeClockAsync(clockA, runA, TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(1));
        await RunWithFakeClockAsync(clockB, runB, TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(1));

        Assert.Empty(handlerA.SchemaErrors);
        Assert.Empty(handlerB.SchemaErrors);
        Assert.NotEmpty(handlerA.RecordedBatches);
        Assert.Equal(handlerA.RecordedBatches.Count, handlerB.RecordedBatches.Count);

        for (var i = 0; i < handlerA.RecordedBatches.Count; i++)
        {
            Assert.Equal(handlerA.RecordedBatches[i].RawJson, handlerB.RecordedBatches[i].RawJson);
        }

        var reportsA = handlerA.RecordedBatches.SelectMany(b => b.Batch.Reports).ToList();
        var reportsB = handlerB.RecordedBatches.SelectMany(b => b.Batch.Reports).ToList();
        Assert.Equal(16, reportsA.Count); // t = 0, 2, 4, ..., 30s
        Assert.Equal(reportsA, reportsB);
    }

    [Fact]
    public async Task Different_seeds_produce_different_report_sequences()
    {
        var (sourceA, clockA, handlerA) = CreateHarness(seed: 100L);
        var (sourceB, clockB, handlerB) = CreateHarness(seed: 200L);

        await RunWithFakeClockAsync(clockA, sourceA.RunForAsync(TimeSpan.FromSeconds(12)), TimeSpan.FromSeconds(12), TimeSpan.FromSeconds(1));
        await RunWithFakeClockAsync(clockB, sourceB.RunForAsync(TimeSpan.FromSeconds(12)), TimeSpan.FromSeconds(12), TimeSpan.FromSeconds(1));

        var reportsA = handlerA.RecordedBatches.SelectMany(b => b.Batch.Reports).ToList();
        var reportsB = handlerB.RecordedBatches.SelectMany(b => b.Batch.Reports).ToList();

        Assert.Equal(reportsA.Count, reportsB.Count);
        Assert.NotEqual(reportsA[0].Lat, reportsB[0].Lat);
        Assert.NotEqual(handlerA.RecordedBatches[0].Batch.BatchId, handlerB.RecordedBatches[0].Batch.BatchId);
    }

    [Fact]
    public async Task Every_generated_batch_validates_against_telemetry_v1_schema_and_stays_in_area()
    {
        // AC 2 (telemetry.v1.yaml) and AC 3 (positions stay inside configured area).
        var area = new CircularSearchArea(SearchCenter, 150.0);
        var (source, clock, handler) = CreateHarness(
            seed: 4242L,
            area: area,
            sourceOptions: new SimulatedSourceOptions
            {
                ParticipationId = ParticipationId,
                SourceId = "sim-alpha-01",
                SamplingInterval = TimeSpan.FromSeconds(2),
                UploadInterval = TimeSpan.FromSeconds(10),
                BatteryPct = 88.5,
                IsCharging = false,
            });

        await RunWithFakeClockAsync(clock, source.RunForAsync(TimeSpan.FromSeconds(120)), TimeSpan.FromSeconds(120), TimeSpan.FromSeconds(1));

        Assert.Empty(handler.SchemaErrors);
        Assert.Equal(12, handler.RecordedBatches.Count); // uploads at 10, 20, ..., 120s

        var expectedSeq = 0L;
        foreach (var recorded in handler.RecordedBatches)
        {
            var outcome = _validator.ValidateLocationBatch(recorded.RawJson);
            Assert.True(outcome.IsValid, string.Join("; ", outcome.Errors));

            Assert.Equal("simulator", recorded.Batch.SourceType);
            Assert.Equal("simulated", recorded.Batch.PrecisionClass);
            Assert.Equal("sim-alpha-01", recorded.Batch.SourceId);
            Assert.Equal(ParticipationId, recorded.Batch.ParticipationId);
            Assert.Equal("simulator", recorded.Batch.ClientInfo?.Platform);

            foreach (var report in recorded.Batch.Reports)
            {
                Assert.Equal(expectedSeq++, report.Seq);
                Assert.True(area.Contains(new GeoPoint(report.Lat, report.Lon)));
                Assert.Equal("simulated", report.PositionSource);
                Assert.Equal(88.5, report.BatteryPct);
                Assert.False(report.IsCharging);
            }
        }

        Assert.Equal(61, expectedSeq); // t = 0, 2, ..., 120s
        Assert.Equal(61, source.NextSequenceNumber);
        Assert.Equal(0, source.BufferedReportCount);
    }

    [Fact]
    public async Task Sequence_numbers_are_strictly_monotonic_and_never_reused_across_flushes_or_retries()
    {
        var (source, clock, handler) = CreateHarness(seed: 77L);

        source.Sample();
        clock.Advance(TimeSpan.FromSeconds(2));
        source.Sample();

        // Simulate transient server error on first upload attempt.
        handler.EnqueueFailure(HttpStatusCode.ServiceUnavailable);
        await Assert.ThrowsAsync<SarApiException>(() => source.FlushAsync());

        // Reports remain buffered and seq continues monotonically without reuse.
        Assert.Equal(2, source.BufferedReportCount);
        Assert.Equal(2, source.NextSequenceNumber);

        clock.Advance(TimeSpan.FromSeconds(2));
        source.Sample(); // seq 2 buffered after the pending 2-report chunk

        var results = await source.FlushAsync();

        Assert.Empty(handler.SchemaErrors);
        Assert.Equal(2, results.Count); // pending chunk [0, 1], then remaining chunk [2]
        Assert.Equal(0, source.BufferedReportCount);

        // First two attempts carried the same idempotent batchId for chunk [0, 1].
        Assert.Equal(3, handler.AttemptedBatchIds.Count);
        Assert.Equal(handler.AttemptedBatchIds[0], handler.AttemptedBatchIds[1]);
        Assert.NotEqual(handler.AttemptedBatchIds[1], handler.AttemptedBatchIds[2]);

        var allSeqs = handler.RecordedBatches.SelectMany(b => b.Batch.Reports).Select(r => r.Seq).ToList();
        Assert.Equal([0L, 1L, 2L], allSeqs);
    }

    [Fact]
    public async Task RunAsync_uploads_until_cancelled_using_injected_time_provider()
    {
        var (source, clock, handler) = CreateHarness(seed: 31415L);
        using var cts = new CancellationTokenSource();

        var runTask = source.RunAsync(cts.Token);

        for (var second = 0; second < 12; second++)
        {
            clock.Advance(TimeSpan.FromSeconds(1));
            await Task.Yield();
        }

        await cts.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => runTask);

        Assert.Empty(handler.SchemaErrors);
        Assert.Equal(2, handler.RecordedBatches.Count); // uploads at t = 6s and t = 12s
        var allSeqs = handler.RecordedBatches.SelectMany(b => b.Batch.Reports).Select(r => r.Seq).ToList();
        Assert.Equal([0L, 1L, 2L, 3L, 4L, 5L, 6L], allSeqs);
    }

    [Fact]
    public async Task Upload_interval_shorter_than_sampling_interval_never_sends_empty_batches()
    {
        var (source, clock, handler) = CreateHarness(
            seed: 55L,
            sourceOptions: new SimulatedSourceOptions
            {
                ParticipationId = ParticipationId,
                SourceId = "sim-fast-upload",
                SamplingInterval = TimeSpan.FromSeconds(5),
                UploadInterval = TimeSpan.FromSeconds(2),
            });

        await RunWithFakeClockAsync(clock, source.RunForAsync(TimeSpan.FromSeconds(10)), TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(1));

        Assert.Empty(handler.SchemaErrors);
        Assert.All(handler.RecordedBatches, b => Assert.NotEmpty(b.Batch.Reports));
        var allSeqs = handler.RecordedBatches.SelectMany(b => b.Batch.Reports).Select(r => r.Seq).ToList();
        Assert.Equal([0L, 1L, 2L], allSeqs);
    }

    [Fact]
    public async Task Buffer_exceeding_max_batch_size_chunks_into_schema_valid_batches()
    {
        var (source, clock, handler) = CreateHarness(
            seed: 88L,
            sourceOptions: new SimulatedSourceOptions
            {
                ParticipationId = ParticipationId,
                SourceId = "sim-chunked",
                MaxReportsPerBatch = 500,
            });

        for (var i = 0; i < 625; i++)
        {
            source.Sample();
            clock.Advance(TimeSpan.FromSeconds(1));
        }

        var results = await source.FlushAsync();

        Assert.Empty(handler.SchemaErrors);
        Assert.Equal(2, results.Count);
        Assert.Equal(2, handler.RecordedBatches.Count);
        Assert.Equal(500, handler.RecordedBatches[0].Batch.Reports.Count);
        Assert.Equal(125, handler.RecordedBatches[1].Batch.Reports.Count);
        Assert.Equal(Enumerable.Range(0, 625).Select(i => (long)i), handler.RecordedBatches.SelectMany(b => b.Batch.Reports).Select(r => r.Seq));
    }

    [Fact]
    public async Task Downlink_config_updates_intervals_and_stop_mode_halts_collection()
    {
        var (source, clock, handler) = CreateHarness(
            seed: 99L,
            sourceOptions: new SimulatedSourceOptions
            {
                ParticipationId = ParticipationId,
                SourceId = "sim-downlink",
                SamplingInterval = TimeSpan.FromSeconds(2),
                UploadInterval = TimeSpan.FromSeconds(4),
            });

        var uploadCount = 0;
        handler.DownlinkFactory = _ =>
        {
            uploadCount++;
            return uploadCount == 1
                ? new Downlink
                {
                    Messages = [],
                    Collection = new DownlinkCollection { Mode = "scanning" },
                    ConfigVersion = 2,
                    Config = new DownlinkConfig
                    {
                        SamplingIntervalSec = 5,
                        UploadIntervalSec = 10,
                    },
                }
                : new Downlink
                {
                    Messages = [],
                    Collection = new DownlinkCollection { Mode = "stop" },
                    ConfigVersion = 3,
                };
        };

        await RunWithFakeClockAsync(clock, source.RunForAsync(TimeSpan.FromSeconds(60)), TimeSpan.FromSeconds(60), TimeSpan.FromSeconds(1));

        Assert.Empty(handler.SchemaErrors);
        Assert.Equal(2, uploadCount);
        Assert.Equal(TimeSpan.FromSeconds(5), source.SamplingInterval);
        Assert.Equal(TimeSpan.FromSeconds(10), source.UploadInterval);
        Assert.Equal("stop", source.CollectionMode);
    }

    [Fact]
    public async Task Downlink_config_keeps_the_intervals_when_the_source_does_not_follow_them()
    {
        var (source, clock, handler) = CreateHarness(
            seed: 99L,
            sourceOptions: new SimulatedSourceOptions
            {
                ParticipationId = ParticipationId,
                SourceId = "sim-run-intervals",
                SamplingInterval = TimeSpan.FromSeconds(2),
                UploadInterval = TimeSpan.FromSeconds(4),
                FollowDownlinkIntervals = false,
            });

        var uploadCount = 0;
        handler.DownlinkFactory = _ =>
        {
            uploadCount++;
            return new Downlink
            {
                Messages = [],
                Collection = new DownlinkCollection { Mode = "scanning" },
                ConfigVersion = 2,
                Config = new DownlinkConfig
                {
                    SamplingIntervalSec = 5,
                    UploadIntervalSec = 10,
                },
            };
        };

        await RunWithFakeClockAsync(clock, source.RunForAsync(TimeSpan.FromSeconds(20)), TimeSpan.FromSeconds(20), TimeSpan.FromSeconds(1));

        Assert.Empty(handler.SchemaErrors);
        Assert.True(uploadCount >= 2);
        Assert.Equal(TimeSpan.FromSeconds(2), source.SamplingInterval);
        Assert.Equal(TimeSpan.FromSeconds(4), source.UploadInterval);
    }

    [Fact]
    public async Task Supports_custom_pluggable_movement_model_with_altitude_fields()
    {
        var fixedModel = new StubMovementModel(
            new MovementSample(
                SearchCenter,
                speedMps: 1.2,
                headingDeg: 90.0,
                horizontalAccuracyM: 0.45,
                altitudeM: 512.4,
                altitudeReference: "msl",
                verticalAccuracyM: 0.8));

        var (source, clock, handler) = CreateHarness(seed: 11L, customMovement: fixedModel);

        source.Sample();
        clock.Advance(TimeSpan.FromSeconds(2));
        source.Sample();
        await source.FlushAsync();

        Assert.Empty(handler.SchemaErrors);
        var batch = Assert.Single(handler.RecordedBatches).Batch;
        Assert.All(batch.Reports, report =>
        {
            Assert.Equal(0.45, report.HorizontalAccuracyM);
            Assert.Equal(512.4, report.AltitudeM);
            Assert.Equal("msl", report.AltitudeReference);
            Assert.Equal(0.8, report.VerticalAccuracyM);
        });
    }

    [Fact]
    public async Task FlushAsync_returns_empty_when_buffer_is_empty()
    {
        var (source, _, handler) = CreateHarness(seed: 12L);

        var results = await source.FlushAsync();

        Assert.Empty(results);
        Assert.Empty(handler.RecordedBatches);
    }

    [Fact]
    public void Options_validation_rejects_invalid_values()
    {
        Assert.Throws<ArgumentException>(() => CreateHarness(
            seed: 1,
            sourceOptions: new SimulatedSourceOptions { ParticipationId = Guid.Empty, SourceId = "sim-1" }));

        Assert.Throws<ArgumentException>(() => CreateHarness(
            seed: 1,
            sourceOptions: new SimulatedSourceOptions { ParticipationId = ParticipationId, SourceId = "   " }));

        Assert.Throws<ArgumentException>(() => CreateHarness(
            seed: 1,
            sourceOptions: new SimulatedSourceOptions { ParticipationId = ParticipationId, SourceId = new string('a', 65) }));

        Assert.Throws<ArgumentException>(() => CreateHarness(
            seed: 1,
            sourceOptions: new SimulatedSourceOptions { ParticipationId = ParticipationId, SourceId = "sim-1", SourceType = "INVALID_CODE" }));

        Assert.Throws<ArgumentOutOfRangeException>(() => CreateHarness(
            seed: 1,
            sourceOptions: new SimulatedSourceOptions { ParticipationId = ParticipationId, SourceId = "sim-1", SamplingInterval = TimeSpan.Zero }));

        Assert.Throws<ArgumentOutOfRangeException>(() => CreateHarness(
            seed: 1,
            sourceOptions: new SimulatedSourceOptions { ParticipationId = ParticipationId, SourceId = "sim-1", UploadInterval = TimeSpan.FromSeconds(-1) }));

        Assert.Throws<ArgumentOutOfRangeException>(() => CreateHarness(
            seed: 1,
            sourceOptions: new SimulatedSourceOptions { ParticipationId = ParticipationId, SourceId = "sim-1", InitialSequenceNumber = -1 }));

        Assert.Throws<ArgumentOutOfRangeException>(() => CreateHarness(
            seed: 1,
            sourceOptions: new SimulatedSourceOptions { ParticipationId = ParticipationId, SourceId = "sim-1", MaxReportsPerBatch = 501 }));

        Assert.Throws<ArgumentOutOfRangeException>(() => CreateHarness(
            seed: 1,
            sourceOptions: new SimulatedSourceOptions { ParticipationId = ParticipationId, SourceId = "sim-1", BatteryPct = 105.0 }));
    }

    private sealed class StubMovementModel(MovementSample sample) : IMovementModel
    {
        public MovementSample Current => sample;

        public MovementSample Advance(TimeSpan elapsed) => sample;
    }
}
