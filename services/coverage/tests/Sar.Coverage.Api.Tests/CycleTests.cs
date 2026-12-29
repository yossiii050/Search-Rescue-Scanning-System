using System.Collections.Concurrent;
using System.Diagnostics.Metrics;
using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Sar.Contracts;
using Sar.Coverage.Infrastructure;
using Sar.Messaging;
using Sar.Testing;
using static Sar.Coverage.Api.Tests.TestEvents;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Coverage.Api.Tests;

/// <summary>S3-06 (#93): processing cycle, events, and snapshot (ADR-0018 rules 13 and 14, ICD-002 sections 4 and 5.3, ICD-003 sections 3.6 to 3.8).</summary>
[Collection("infrastructure")]
public sealed class CycleTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;

    private NatsEventBus NewBus() => new(Options.Create(new MessagingOptions { Url = infra.NatsUrl }), NullLogger<NatsEventBus>.Instance);

    /// <summary>Collects the coverage events of the bus from the beginning of the stream.</summary>
    private sealed class Listener : IAsyncDisposable
    {
        private readonly NatsEventBus _bus;
        private readonly CancellationTokenSource _cts = new();
        private readonly Task _consumer;

        public ConcurrentQueue<EventEnvelope> Events { get; } = new();

        private Listener(NatsEventBus bus)
        {
            _bus = bus;
            _consumer = Task.Run(() => bus.ConsumeAsync(
                new EventConsumerOptions("COVERAGE", "cov-test-" + Guid.NewGuid().ToString("N")[..10], ["sar.coverage.updated.*", "sar.coverage.gaps-updated.*"]),
                (e, _) =>
                {
                    Events.Enqueue(e);
                    return ValueTask.CompletedTask;
                },
                _cts.Token));
        }

        public static async Task<Listener> StartAsync(InfrastructureFixture infra)
        {
            var bus = new NatsEventBus(Options.Create(new MessagingOptions { Url = infra.NatsUrl }), NullLogger<NatsEventBus>.Instance);
            await bus.EnsureStreamsAsync([StreamDefinition.Coverage]);
            return new Listener(bus);
        }

        public List<EventEnvelope> Of(Guid incident) => [.. Events.Where(e => e.IncidentId == incident).OrderBy(e => e.StreamSeq)];

        public List<(EventEnvelope Envelope, CoverageUpdatedData Data)> Updated(Guid incident) =>
            [.. Of(incident).Where(e => e.Type == CoverageEvents.UpdatedType).Select(e => (e, JsonSerializer.Deserialize<CoverageUpdatedData>(e.Data.GetRawText(), Json)!))];

        public List<(EventEnvelope Envelope, CoverageGaps Data)> Gaps(Guid incident) =>
            [.. Of(incident).Where(e => e.Type == CoverageEvents.GapsUpdatedType).Select(e => (e, JsonSerializer.Deserialize<CoverageGaps>(e.Data.GetRawText(), Json)!))];

        public async ValueTask DisposeAsync()
        {
            await _cts.CancelAsync();
            try
            {
                await _consumer;
            }
            catch (OperationCanceledException)
            {
                // stopped
            }

            await _bus.DisposeAsync();
            _cts.Dispose();
        }
    }

    private async Task<(NatsEventBus Bus, Guid Incident, Guid Participation)> SeedAsync(CoverageFactory factory, double radiusM = 500, IReadOnlyList<CollectionWindow>? windows = null)
    {
        var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Telemetry, StreamDefinition.Coverage]);
        _ = factory.Server;
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        await bus.PublishAsync(Incident(incident, radiusM: radiusM));
        await bus.PublishAsync(Participation(incident, participation, 1, windows ?? [Window(T0.AddHours(-1))]));
        await EventuallyAsync(
            async () => await CountAsync(factory.ConnectionString, "SELECT (SELECT count(*) FROM incidents WHERE id = @i) + (SELECT count(*) FROM participations WHERE id = @p)", ("i", incident), ("p", participation)) == 2,
            "the read models");
        return (bus, incident, participation);
    }

    private static AcceptedReport[] Walk(int count, long firstSeq = 1, double startSeconds = 10, double stepSeconds = 4, double stepM = 5, double startEast = 0) =>
        [.. Enumerable.Range(0, count).Select(i => Report(firstSeq + i, startSeconds + (i * stepSeconds), startEast + (i * stepM)))];


    private static Task WaitAsync(Func<bool> condition, string what) => EventuallyAsync(() => Task.FromResult(condition()), what);

    private static async Task<JsonElement> SnapshotAsync(CoverageFactory factory, Guid incident, string principal = "viewer")
    {
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Principal", principal);
        using var response = await client.GetAsync(new Uri($"/v1/c2/incidents/{incident:D}/coverage-snapshot", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();
    }

    // ---- AC 3: contracts ----

    [Fact]
    public void A_safety_tracking_window_does_not_count_as_coverage()
    {
        var row = new ParticipationRow
        {
            CollectionWindows = [Window(T0, T0.AddHours(1)), new CollectionWindow { From = T0.AddHours(1), Kind = "safety" }],
        };

        var window = Assert.Single(EngineMapping.Windows(row)); // FR-515 AC 2

        Assert.Equal(T0.AddHours(1), window.To);
    }

    [Fact]
    public async Task The_cycle_publishes_items_statistics_and_gaps_that_validate_against_the_contracts()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra);
        await using var listener = await Listener.StartAsync(infra);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;

        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(40)));
        await WaitAsync(() => listener.Updated(incident).Count >= 1 && listener.Gaps(incident).Count >= 1, "an updated and a gaps event");

        foreach (var e in listener.Of(incident))
        {
            // The CloudEvents envelope (ICD-003 section 1) with the strict time form, as bus-telemetry.v1.yaml requires.
            var wire = JsonSerializer.Serialize(new
            {
                id = e.Id,
                type = e.Type,
                source = e.Source,
                time = e.Time.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture),
                specversion = "1.0",
                incidentid = e.IncidentId,
                streamseq = e.StreamSeq,
                data = e.Data,
            });
            var envelopeResult = ContractSchemas.Validate("events", "EventEnvelope", wire);
            Assert.True(envelopeResult.IsValid, string.Join("; ", envelopeResult.Errors));
        }

        foreach (var (envelope, _) in listener.Updated(incident))
        {
            var data = ContractSchemas.Validate("c2", "CoverageUpdatedData", envelope.Data.GetRawText());
            Assert.True(data.IsValid, string.Join("; ", data.Errors));
            Assert.Equal("coverage", envelope.Source);
        }

        foreach (var (envelope, _) in listener.Gaps(incident))
        {
            var data = ContractSchemas.Validate("c2", "CoverageGaps", envelope.Data.GetRawText());
            Assert.True(data.IsValid, string.Join("; ", data.Errors));
        }

        var first = listener.Updated(incident)[0];
        var item = Assert.Single(first.Data.Upserted);
        Assert.Equal(participation, item.ParticipationId);
        Assert.Equal("area", item.Type);
        Assert.Equal("thorough", item.Depth);
        Assert.Equal("normal", item.Quality);
        Assert.Equal(20, item.SweepWidthM);
        Assert.True(first.Data.Stats.SearchArea.CoveredPct > 0);
        Assert.True(first.Data.Stats.IsEstimate);

        var snapshot = await SnapshotAsync(factory, incident);
        var validation = ContractSchemas.Validate("c2", "CoverageSnapshot", snapshot.GetRawText());
        Assert.True(validation.IsValid, string.Join("; ", validation.Errors));
    }

    // ---- AC 2: snapshot and sequences ----

    [Fact]
    public async Task The_snapshot_as_of_seq_is_the_highest_committed_sequence_and_matches_the_bus()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra);
        await using var listener = await Listener.StartAsync(infra);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(30)));
        await WaitAsync(() => listener.Gaps(incident).Count >= 1 && listener.Updated(incident).Count >= 1, "events");
        await Task.Delay(500); // let the cycle settle

        var snapshot = await SnapshotAsync(factory, incident);

        var dbSeq = await CountAsync(factory.ConnectionString, "SELECT last_seq FROM coverage_seq WHERE incident_id = @i", ("i", incident));
        Assert.Equal(dbSeq, snapshot.GetProperty("asOfSeq").GetInt64());
        Assert.Equal(dbSeq, listener.Of(incident).Max(e => e.StreamSeq));
        Assert.Equal(1, snapshot.GetProperty("items").GetArrayLength());
        Assert.True(snapshot.GetProperty("stats").GetProperty("searchArea").GetProperty("coveredPct").GetDouble() > 0);
        Assert.True(snapshot.GetProperty("stats").GetProperty("isEstimate").GetBoolean());
        Assert.True(snapshot.TryGetProperty("gaps", out var gaps) && gaps.GetProperty("isEstimate").GetBoolean());
    }

    [Fact]
    public async Task An_incident_without_coverage_has_an_empty_snapshot_at_sequence_zero()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra);
        var (bus, incident, _) = await SeedAsync(factory);
        await using var _1 = bus;

        var snapshot = await SnapshotAsync(factory, incident);

        Assert.Equal(0, snapshot.GetProperty("asOfSeq").GetInt64());
        Assert.Equal(0, snapshot.GetProperty("items").GetArrayLength());
        Assert.Equal(0, snapshot.GetProperty("stats").GetProperty("searchArea").GetProperty("coveredPct").GetDouble());
        Assert.False(snapshot.TryGetProperty("gaps", out _));
        Assert.True(ContractSchemas.Validate("c2", "CoverageSnapshot", snapshot.GetRawText()).IsValid);
    }

    [Fact]
    public async Task The_snapshot_requires_c2_view_and_a_known_incident()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra);
        var (bus, incident, _) = await SeedAsync(factory);
        await using var _1 = bus;
        using var anonymous = factory.CreateClient();
        using var casual = factory.CreateClient();
        casual.DefaultRequestHeaders.Add("X-Dev-Principal", "casual");
        using var viewer = factory.CreateClient();
        viewer.DefaultRequestHeaders.Add("X-Dev-Principal", "viewer");

        using var unauthenticated = await anonymous.GetAsync(new Uri($"/v1/c2/incidents/{incident:D}/coverage-snapshot", UriKind.Relative));
        using var forbidden = await casual.GetAsync(new Uri($"/v1/c2/incidents/{incident:D}/coverage-snapshot", UriKind.Relative));
        using var unknown = await viewer.GetAsync(new Uri($"/v1/c2/incidents/{Guid.NewGuid():D}/coverage-snapshot", UriKind.Relative));

        Assert.Equal(HttpStatusCode.Unauthorized, unauthenticated.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
    }

    [Fact]
    public async Task Sequences_are_contiguous_across_a_restart()
    {
        var cs = await infra.CreateDatabaseAsync();
        await using var listener = await Listener.StartAsync(infra);
        Guid incident;
        Guid participation;
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Telemetry, StreamDefinition.Coverage]);
        await using (var first = CoverageFactory.Create(cs, infra.NatsUrl))
        {
            (var seedBus, incident, participation) = await SeedAsync(first);
            await using var _ = seedBus;
            await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(20)));
            await WaitAsync(() => listener.Gaps(incident).Count >= 1, "the first events");
        }

        await using var second = CoverageFactory.Create(cs, infra.NatsUrl);
        _ = second.Server;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(20, firstSeq: 21, startSeconds: 400, startEast: 200)));
        await WaitAsync(() => listener.Updated(incident).Count >= 2, "the events after the restart");
        await Task.Delay(1200);

        var seqs = listener.Of(incident).Select(e => e.StreamSeq!.Value).ToList();
        Assert.Equal(Enumerable.Range(1, seqs.Count).Select(i => (long)i), seqs);
        Assert.Equal(seqs.Max(), (await SnapshotAsync(second, incident)).GetProperty("asOfSeq").GetInt64());
    }

    // ---- AC 1: crash safety ----

    [Fact]
    public async Task Killing_the_process_between_intake_and_cycle_loses_no_coverage()
    {
        var cs = await infra.CreateDatabaseAsync();
        await using var listener = await Listener.StartAsync(infra);
        Guid incident;
        Guid participation;
        await using (var first = CoverageFactory.Create(cs, infra.NatsUrl, new() { ["Sar:Coverage:CycleIntervalSec"] = "3000" })) // the cycle never runs
        {
            (var bus, incident, participation) = await SeedAsync(first);
            await using var _ = bus;
            await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(30)));
            await EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM track_points WHERE participation_id = @p", ("p", participation)) == 30, "the points");
            Assert.Equal(0, await CountAsync(cs, "SELECT count(*) FROM items WHERE incident_id = @i", ("i", incident)));
            Assert.True(await CountAsync(cs, "SELECT count(*) FROM dirty_buckets WHERE participation_id = @p", ("p", participation)) > 0);
        }

        await using var second = CoverageFactory.Create(cs, infra.NatsUrl);
        _ = second.Server;

        await WaitAsync(() => listener.Updated(incident).Sum(u => u.Data.Upserted.Count) >= 1, "the coverage after the restart");
        Assert.Equal(1, await CountAsync(cs, "SELECT count(*) FROM items WHERE incident_id = @i", ("i", incident)));
        await EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM dirty_buckets WHERE participation_id = @p", ("p", participation)) == 0, "the marks to be cleared");
    }

    [Fact]
    public async Task Killing_the_process_between_commit_and_publish_loses_no_event()
    {
        var cs = await infra.CreateDatabaseAsync();
        await using var listener = await Listener.StartAsync(infra);
        Guid incident;
        Guid participation;
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Telemetry, StreamDefinition.Coverage]);
        await using (var first = CoverageFactory.Create(cs, infra.NatsUrl, new() { ["Sar:Coverage:CycleIntervalSec"] = "3000" })) // the cycle runs only after the restart
        {
            (var seedBus, incident, participation) = await SeedAsync(first);
            await seedBus.DisposeAsync();
            await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(30)));
            await EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM track_points WHERE participation_id = @p", ("p", participation)) == 30, "the points");
        }

        // NATS is unreachable: the cycle commits its events to the outbox but nothing can be published (NFR-803).
        await using (var offline = CoverageFactory.Create(cs, "nats://127.0.0.1:1"))
        {
            _ = offline.Server;

            await EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM items WHERE incident_id = @i", ("i", incident)) == 1, "the cycle without NATS");
            Assert.True(await CountAsync(cs, "SELECT count(*) FROM outbox WHERE sent_at IS NULL") > 0);
        }

        Assert.Empty(listener.Of(incident)); // nothing was published
        await using var recovered = CoverageFactory.Create(cs, infra.NatsUrl);
        _ = recovered.Server;

        await WaitAsync(() => listener.Updated(incident).Count >= 1 && listener.Gaps(incident).Count >= 1, "the outbox to be published after the restart");
        Assert.Equal([1L, 2L], listener.Of(incident).Select(e => e.StreamSeq!.Value).Order().Take(2));
    }

    // ---- cycle behavior ----

    [Fact]
    public async Task A_recomputed_bucket_that_did_not_change_publishes_nothing()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra);
        await using var listener = await Listener.StartAsync(infra);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(10)));
        await WaitAsync(() => listener.Gaps(incident).Count >= 1 && listener.Updated(incident).Count >= 1, "the first coverage");
        await Task.Delay(800);
        var eventsBefore = listener.Of(incident).Count;

        // A report worse than the rejection threshold marks the bucket dirty but adds no coverage.
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(100, 30, eastM: 20, accuracyM: 80)));
        await EventuallyAsync(async () => await CountAsync(factory.ConnectionString, "SELECT count(*) FROM track_points WHERE participation_id = @p", ("p", participation)) == 11, "the excluded point");
        await EventuallyAsync(async () => await CountAsync(factory.ConnectionString, "SELECT count(*) FROM dirty_buckets WHERE participation_id = @p", ("p", participation)) == 0, "the cycle");
        await Task.Delay(500);

        Assert.Equal(eventsBefore, listener.Of(incident).Count);
        Assert.Equal(eventsBefore, await CountAsync(factory.ConnectionString, "SELECT last_seq FROM coverage_seq WHERE incident_id = @i", ("i", incident)));
    }

    [Fact]
    public async Task A_mark_set_after_the_cycle_read_the_marks_survives_the_cleanup()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: new() { ["Sar:Coverage:CycleIntervalSec"] = "3000" });
        _ = factory.Server;
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        var bucket = T0;
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<CoverageDbContext>();

        await DirtyBuckets.MarkAsync(db, incident, participation, [bucket], T0, T0, CancellationToken.None);
        await DirtyBuckets.MarkAsync(db, incident, participation, [bucket], T0.AddSeconds(1), T0.AddSeconds(1), CancellationToken.None);

        // The cycle read generation 2 and clears generation 2 only; a mark re-set meanwhile has generation 3 and stays.
        await DirtyBuckets.MarkAsync(db, incident, participation, [bucket], T0.AddSeconds(2), T0.AddSeconds(2), CancellationToken.None);
        await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM dirty_buckets WHERE participation_id = {participation} AND bucket_start = {bucket} AND generation = {2L}");

        Assert.Equal(1, await CountAsync(factory.ConnectionString, "SELECT count(*) FROM dirty_buckets WHERE participation_id = @p AND generation = 3", ("p", participation)));
        Assert.Equal(1, await CountAsync(factory.ConnectionString, "SELECT count(*) FROM dirty_buckets WHERE participation_id = @p AND received_at = @r", ("p", participation), ("r", T0.UtcDateTime))); // the oldest receive time is kept
    }

    [Fact]
    public async Task A_search_area_that_is_not_a_circle_stores_items_but_no_gaps_and_does_not_keep_the_worker_busy()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra);
        await using var listener = await Listener.StartAsync(infra);
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Telemetry, StreamDefinition.Coverage]);
        _ = factory.Server;
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        await bus.PublishAsync(Incident(incident, shapeType: "polygon"));
        await bus.PublishAsync(Participation(incident, participation, 1, [Window(T0.AddHours(-1))]));

        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(10)));

        await WaitAsync(() => listener.Updated(incident).Sum(u => u.Data.Upserted.Count) >= 1, "the items");
        await EventuallyAsync(async () => await CountAsync(factory.ConnectionString, "SELECT count(*) FROM aggregates WHERE incident_id = @i AND NOT gaps_dirty AND NOT needs_refresh", ("i", incident)) == 1, "an idle aggregate");
        Assert.Empty(listener.Gaps(incident)); // gaps need a search area the engine can compute
    }

    // ---- AC 4: back-fill (FR-607) ----

    [Fact]
    public async Task A_back_filled_bucket_is_republished_with_the_same_item_id_and_an_emptied_item_is_removed()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra);
        await using var listener = await Listener.StartAsync(infra);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;

        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(10, firstSeq: 1, startSeconds: 10)));
        await WaitAsync(() => listener.Updated(incident).Count >= 1, "the live coverage");
        var live = listener.Updated(incident)[0].Data.Upserted.Single();

        // A delayed report from the same bucket (an outage delivered late) extends the item: same id, larger geometry.
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(10, firstSeq: 11, startSeconds: 50, startEast: 45)));
        await WaitAsync(() => listener.Updated(incident).Count >= 2, "the back-filled coverage");
        var filled = listener.Updated(incident)[1].Data.Upserted.Single();
        Assert.Equal(live.ItemId, filled.ItemId);
        Assert.True(filled.ToTime > live.ToTime);
        Assert.Empty(listener.Updated(incident)[1].Data.RemovedItemIds);

        // The collection window is corrected so that the whole period falls outside it: the item is emptied and removed.
        await bus.PublishAsync(Participation(incident, participation, 2, [Window(T0.AddHours(-2), T0.AddHours(-1))]));
        await WaitAsync(() => listener.Updated(incident).Any(u => u.Data.RemovedItemIds.Contains(live.ItemId)), "the removal");
        await EventuallyAsync(async () => await CountAsync(factory.ConnectionString, "SELECT count(*) FROM items WHERE incident_id = @i", ("i", incident)) == 0, "the item to be deleted");
        var stats = listener.Updated(incident).Last().Data.Stats.SearchArea;
        Assert.Equal(0, stats.CoveredPct);
        Assert.Empty((await SnapshotAsync(factory, incident)).GetProperty("items").EnumerateArray());
    }

    [Fact]
    public async Task A_late_batch_gives_the_same_items_as_the_same_reports_arriving_live()
    {
        // Live: every report in order. Late: the middle of the track arrives last (a 15-minute outage delivered late).
        var track = Walk(60, startSeconds: 10, stepSeconds: 10, stepM: 8);
        string[] liveGeometry;
        await using (var factory = await CoverageFactory.CreateAsync(infra))
        {
            var (bus, incident, participation) = await SeedAsync(factory);
            await using var _ = bus;
            foreach (var chunk in track.Chunk(10))
            {
                await bus.PublishAsync(Reports(incident, participation, "sim-1", chunk));
            }

            await EventuallyAsync(async () => await CountAsync(factory.ConnectionString, "SELECT count(*) FROM dirty_buckets WHERE incident_id = @i", ("i", incident)) == 0
                && await CountAsync(factory.ConnectionString, "SELECT count(*) FROM items WHERE incident_id = @i", ("i", incident)) > 0, "the live items");
            await Task.Delay(500);
            liveGeometry = await ItemShapesAsync(factory.ConnectionString, incident);
        }

        await using var late = await CoverageFactory.CreateAsync(infra);
        var (lateBus, lateIncident, lateParticipation) = await SeedAsync(late);
        await using var _2 = lateBus;
        var first = track[..20];
        var outage = track[20..40];
        var rest = track[40..];
        await lateBus.PublishAsync(Reports(lateIncident, lateParticipation, "sim-1", first));
        await lateBus.PublishAsync(Reports(lateIncident, lateParticipation, "sim-1", rest));
        await Task.Delay(1500);
        await lateBus.PublishAsync(Reports(lateIncident, lateParticipation, "sim-1", outage));
        await EventuallyAsync(async () => await CountAsync(late.ConnectionString, "SELECT count(*) FROM track_points WHERE participation_id = @p", ("p", lateParticipation)) == 60, "all points");
        await EventuallyAsync(async () => await CountAsync(late.ConnectionString, "SELECT count(*) FROM dirty_buckets WHERE incident_id = @i", ("i", lateIncident)) == 0, "the cycle to finish");
        await Task.Delay(500);

        Assert.Equal(liveGeometry.Length, (await ItemShapesAsync(late.ConnectionString, lateIncident)).Length);
        Assert.Equal(liveGeometry, await ItemShapesAsync(late.ConnectionString, lateIncident));
    }

    private static async Task<string[]> ItemShapesAsync(string cs, Guid incident)
    {
        await using var connection = new Npgsql.NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new Npgsql.NpgsqlCommand("SELECT quality || '|' || (extract(epoch from bucket_start) - extract(epoch from (SELECT min(bucket_start) FROM items WHERE incident_id = @i)))::text || '|' || geometry::text FROM items WHERE incident_id = @i ORDER BY bucket_start, quality", connection);
        command.Parameters.AddWithValue("i", incident);
        var list = new List<string>();
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            list.Add(reader.GetString(0));
        }

        return [.. list];
    }

    // ---- AC 5: two incidents ----

    [Fact]
    public async Task The_coverage_of_two_concurrent_incidents_never_mixes()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra);
        await using var listener = await Listener.StartAsync(infra);
        var (bus, incidentA, participationA) = await SeedAsync(factory);
        await using var _ = bus;
        var incidentB = Guid.NewGuid();
        var participationB = Guid.NewGuid();
        await bus.PublishAsync(Incident(incidentB));
        await bus.PublishAsync(Participation(incidentB, participationB, 1, [Window(T0.AddHours(-1))]));

        await bus.PublishAsync(Reports(incidentA, participationA, "sim-a", Walk(10)));
        await bus.PublishAsync(Reports(incidentB, participationB, "sim-b", Walk(40, stepM: 10)));
        await WaitAsync(() => listener.Gaps(incidentA).Count >= 1 && listener.Gaps(incidentB).Count >= 1, "both incidents");
        await Task.Delay(800);

        var a = await SnapshotAsync(factory, incidentA);
        var b = await SnapshotAsync(factory, incidentB);
        Assert.All(a.GetProperty("items").EnumerateArray(), i => Assert.Equal(participationA, i.GetProperty("participationId").GetGuid()));
        Assert.All(b.GetProperty("items").EnumerateArray(), i => Assert.Equal(participationB, i.GetProperty("participationId").GetGuid()));
        Assert.NotEqual(
            a.GetProperty("stats").GetProperty("searchArea").GetProperty("coveredPct").GetDouble(),
            b.GetProperty("stats").GetProperty("searchArea").GetProperty("coveredPct").GetDouble());
        Assert.Equal([1L, 2L], listener.Of(incidentA).Select(e => e.StreamSeq!.Value).Order().Take(2)); // each incident has its own sequence from 1
        Assert.Equal([1L, 2L], listener.Of(incidentB).Select(e => e.StreamSeq!.Value).Order().Take(2));
        Assert.All(listener.Updated(incidentA), u => Assert.All(u.Data.Upserted, i => Assert.Equal(participationA, i.ParticipationId)));
    }

    // ---- rule 14: splitting and throttling; search area ----

    [Fact]
    public async Task A_large_change_is_split_into_events_with_their_own_sequence_and_the_current_statistics()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: new()
        {
            ["Sar:Coverage:BucketSeconds"] = "10",
            ["Sar:Coverage:MaxItemsPerEvent"] = "2",
        });
        await using var listener = await Listener.StartAsync(infra);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;

        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(7, startSeconds: 0, stepSeconds: 10, stepM: 5))); // six segments in six buckets

        await WaitAsync(() => listener.Updated(incident).Sum(u => u.Data.Upserted.Count) >= 6, "six items");
        var updated = listener.Updated(incident);
        Assert.Equal(3, updated.Count);
        Assert.All(updated, u => Assert.True(u.Data.Upserted.Count <= 2));
        Assert.Equal(updated.Select(u => u.Envelope.StreamSeq), updated.Select(u => u.Envelope.StreamSeq).Order());
        Assert.All(updated, u => Assert.True(u.Data.Stats.IsEstimate));
        Assert.Equal(6, updated.SelectMany(u => u.Data.Upserted).Select(i => i.ItemId).Distinct().Count());
    }

    [Fact]
    public async Task Gaps_events_are_published_at_most_once_per_interval()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: new() { ["Sar:Coverage:GapsIntervalSec"] = "2" });
        await using var listener = await Listener.StartAsync(infra);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;

        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(10)));
        await WaitAsync(() => listener.Gaps(incident).Count >= 1, "the first gaps");
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(10, firstSeq: 11, startSeconds: 60, startEast: 100)));
        await WaitAsync(() => listener.Updated(incident).Count >= 2, "the second change");
        Assert.Single(listener.Gaps(incident)); // the second gaps event waits for the interval

        await WaitAsync(() => listener.Gaps(incident).Count >= 2, "the throttled gaps");
        var times = listener.Gaps(incident).Select(g => g.Envelope.Time).ToList();
        Assert.True((times[1] - times[0]).TotalSeconds >= 2, "gaps events are at least the interval apart");
        Assert.True(listener.Gaps(incident)[^1].Data.Uncovered.HasValue);
    }

    [Fact]
    public async Task A_new_search_area_recomputes_the_statistics_and_the_gaps()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra);
        await using var listener = await Listener.StartAsync(infra);
        var (bus, incident, participation) = await SeedAsync(factory, radiusM: 100);
        await using var _ = bus;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Walk(20)));
        await WaitAsync(() => listener.Updated(incident).Count >= 1 && listener.Gaps(incident).Count >= 1, "the first coverage");
        await Task.Delay(800);
        var before = listener.Updated(incident).Last().Data.Stats.SearchArea.CoveredPct;
        var updatedBefore = listener.Updated(incident).Count;
        var gapsBefore = listener.Gaps(incident).Count;

        await bus.PublishAsync(Incident(incident, version: 2, radiusM: 1000));

        await WaitAsync(() => listener.Updated(incident).Count > updatedBefore && listener.Gaps(incident).Count > gapsBefore, "the recomputation");
        var after = listener.Updated(incident).Last();
        Assert.Empty(after.Data.Upserted);
        Assert.True(after.Data.Stats.SearchArea.CoveredPct < before / 10); // the same coverage in a 10 times wider radius
    }

    // ---- NFR-105 metric ----

    [Fact]
    public async Task The_report_to_event_latency_is_recorded()
    {
        var recorded = new ConcurrentQueue<double>();
        using var meterListener = new MeterListener();
        meterListener.InstrumentPublished = (instrument, l) =>
        {
            if (instrument.Meter.Name == CoverageMetrics.MeterName && instrument.Name == "sar.coverage.report_to_event_seconds")
            {
                l.EnableMeasurementEvents(instrument);
            }
        };
        meterListener.SetMeasurementEventCallback<double>((_, value, _, _) => recorded.Enqueue(value));
        meterListener.Start();
        await using var factory = await CoverageFactory.CreateAsync(infra);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;

        var received = DateTimeOffset.UtcNow;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", [.. Walk(10).Select(r => r with { ReceivedAt = received })]));

        // The meter is process-wide and a new database replays older events (with old receive times): look for this report's measurement.
        await WaitAsync(() => recorded.Any(v => v < 60), "a latency measurement of this report");
        Assert.Contains(recorded, v => v is >= 0 and < 60);
    }
}
