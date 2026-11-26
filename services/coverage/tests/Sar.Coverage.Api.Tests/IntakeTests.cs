using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Sar.Messaging;
using Sar.Testing;
using static Sar.Coverage.Api.Tests.TestEvents;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Coverage.Api.Tests;

/// <summary>S3-03 (#90): read models of operations events, the track working copy, and dirty-bucket marks (ADR-0018 rules 1, 2, 8, 13).</summary>
[Collection("infrastructure")]
public sealed class IntakeTests(InfrastructureFixture infra)
{
    private NatsEventBus NewBus() => new(Options.Create(new MessagingOptions { Url = infra.NatsUrl }), NullLogger<NatsEventBus>.Instance);

    private static readonly DateTimeOffset B0 = T0;

    /// <summary>These tests look at intake alone: the processing cycle (S3-06) would clear the dirty marks they assert on.</summary>
    private static Dictionary<string, string?> IdleCycle => new() { ["Sar:Coverage:CycleIntervalSec"] = "3000" };

    private static async Task<long> PointsAsync(string cs, Guid participation) =>
        await CountAsync(cs, "SELECT count(*) FROM track_points WHERE participation_id = @p", ("p", participation));

    private static Task WaitForPointsAsync(string cs, Guid participation, long expected) =>
        EventuallyAsync(async () => await PointsAsync(cs, participation) == expected, $"{expected} points of {participation}");

    private async Task<(NatsEventBus Bus, Guid Incident, Guid Participation)> SeedAsync(CoverageFactory factory, IReadOnlyList<Sar.Contracts.CollectionWindow>? windows = null)
    {
        var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Telemetry]);
        _ = factory.Server; // start the host and its consumers
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        await bus.PublishAsync(Incident(incident));
        await bus.PublishAsync(Participation(incident, participation, 1, windows ?? [Window(T0.AddHours(-1))]));
        await EventuallyAsync(
            async () => await CountAsync(factory.ConnectionString, "SELECT count(*) FROM participations WHERE id = @p", ("p", participation)) == 1,
            "the participation read model");
        return (bus, incident, participation);
    }

    // ---- read models ----

    [Fact]
    public async Task Incident_event_builds_the_read_model_and_fixes_the_projection_origin_at_first_sight()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations]);
        _ = factory.Server;
        var incident = Guid.NewGuid();
        var cs = factory.ConnectionString;

        await bus.PublishAsync(Incident(incident, version: 1, lat: 31.01, lon: 34.95));
        await EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM incidents WHERE id = @i", ("i", incident)) == 1, "the incident");

        // AC 3: a later event with a different reference point and new settings changes everything except the origin.
        await bus.PublishAsync(Incident(incident, version: 2, lat: 31.05, lon: 34.99, history: [Settings(T0), Settings(T0.AddMinutes(10), sweepWidthM: 40)]));
        await EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM incidents WHERE id = @i AND version = 2", ("i", incident)) == 1, "version 2");

        Assert.Equal(1, await CountAsync(cs, "SELECT count(*) FROM incidents WHERE id = @i AND origin_lat = 31.01 AND origin_lon = 34.95", ("i", incident)));
        Assert.Equal(1, await CountAsync(cs, "SELECT count(*) FROM incidents WHERE id = @i AND reference_lat = 31.05 AND reference_lon = 34.99", ("i", incident)));
        Assert.Equal(2, await CountAsync(cs, "SELECT jsonb_array_length(settings_history) FROM incidents WHERE id = @i", ("i", incident)));
        Assert.Equal(1, await CountAsync(cs, "SELECT count(*) FROM incidents WHERE id = @i AND search_area_shape_type = 'circle' AND search_radius_m = 500", ("i", incident)));
    }

    [Fact]
    public async Task An_older_incident_version_never_overwrites_a_newer_one()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations]);
        _ = factory.Server;
        var incident = Guid.NewGuid();
        var cs = factory.ConnectionString;

        await bus.PublishAsync(Incident(incident, version: 3, lat: 31.03));
        await EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM incidents WHERE id = @i AND version = 3", ("i", incident)) == 1, "version 3");
        await bus.PublishAsync(Incident(incident, version: 2, lat: 31.99));
        var marker = Guid.NewGuid();
        await bus.PublishAsync(Incident(marker)); // processed after the stale event: when it is there, the stale one was handled
        await EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM incidents WHERE id = @i", ("i", marker)) == 1, "the marker");

        Assert.Equal(1, await CountAsync(cs, "SELECT count(*) FROM incidents WHERE id = @i AND version = 3 AND reference_lat = 31.03", ("i", incident)));
    }

    [Fact]
    public async Task An_incident_event_without_a_settings_history_reads_as_the_nfr_402_defaults_from_opened_at()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations]);
        _ = factory.Server;
        var incident = Guid.NewGuid();

        await bus.PublishAsync(Incident(incident, withHistory: false));
        await EventuallyAsync(async () => await CountAsync(factory.ConnectionString, "SELECT count(*) FROM incidents WHERE id = @i", ("i", incident)) == 1, "the incident");

        Assert.Equal(1, await CountAsync(factory.ConnectionString, "SELECT jsonb_array_length(settings_history) FROM incidents WHERE id = @i", ("i", incident)));
        Assert.Equal(1, await CountAsync(factory.ConnectionString, "SELECT count(*) FROM incidents WHERE id = @i AND (settings_history->0->>'sweepWidthM')::float = 20", ("i", incident)));
    }

    [Fact]
    public async Task Participation_event_stores_windows_team_and_task_and_ignores_older_versions()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var team = Guid.NewGuid();
        var task = Guid.NewGuid();
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;
        var cs = factory.ConnectionString;

        await bus.PublishAsync(Participation(incident, participation, 2, [Window(T0, T0.AddMinutes(5)), Window(T0.AddMinutes(10))], task, team));
        await EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM participations WHERE id = @p AND version = 2", ("p", participation)) == 1, "version 2");
        await bus.PublishAsync(Participation(incident, participation, 1, []));
        var marker = Guid.NewGuid();
        await bus.PublishAsync(Participation(incident, marker, 1, []));
        await EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM participations WHERE id = @p", ("p", marker)) == 1, "the marker");

        Assert.Equal(2, await CountAsync(cs, "SELECT jsonb_array_length(collection_windows) FROM participations WHERE id = @p", ("p", participation)));
        Assert.Equal(1, await CountAsync(cs, "SELECT count(*) FROM participations WHERE id = @p AND task_id = @t AND team_id = @m", ("p", participation), ("t", task), ("m", team)));
    }

    // ---- track intake (AC 1) ----

    [Fact]
    public async Task A_duplicated_event_or_report_adds_no_point()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;
        var cs = factory.ConnectionString;

        var first = Reports(incident, participation, "sim-1", Report(1, 10), Report(2, 14), Report(3, 18));
        await bus.PublishAsync(first);
        await WaitForPointsAsync(cs, participation, 3);

        // The same event again, a new event with the same reports, and a batch that overlaps by one report.
        await bus.PublishAsync(first);
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(1, 10), Report(2, 14), Report(3, 18)));
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(3, 18), Report(4, 22), Report(5, 26)));
        await WaitForPointsAsync(cs, participation, 5);
        await Task.Delay(500);

        Assert.Equal(5, await PointsAsync(cs, participation));
        Assert.Equal(5, await CountAsync(cs, "SELECT count(DISTINCT (source_id, seq)) FROM track_points WHERE participation_id = @p", ("p", participation)));
    }

    [Fact]
    public async Task The_same_sequence_of_another_source_is_another_point()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;

        await bus.PublishAsync(Reports(incident, participation, "phone-1", Report(1, 10)));
        await bus.PublishAsync(Reports(incident, participation, "watch-1", Report(1, 12)));

        await WaitForPointsAsync(factory.ConnectionString, participation, 2);
    }

    [Fact]
    public async Task A_report_that_arrives_before_its_read_models_is_stored_and_its_buckets_stay_marked()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Telemetry]);
        _ = factory.Server;
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        var cs = factory.ConnectionString;

        // The streams are not ordered: nothing is lost and nothing waits.
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(1, 10), Report(2, 610)));
        await WaitForPointsAsync(cs, participation, 2);
        Assert.Equal([B0, B0.AddSeconds(300), B0.AddSeconds(600)], await DirtyAsync(cs, participation)); // without the models the whole stored track is marked

        await bus.PublishAsync(Incident(incident));
        await bus.PublishAsync(Participation(incident, participation, 1, [Window(T0.AddHours(-1))]));
        await EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM participations WHERE id = @p", ("p", participation)) == 1, "the participation");

        Assert.Equal(2, await PointsAsync(cs, participation));
        Assert.Equal([B0, B0.AddSeconds(300), B0.AddSeconds(600)], await DirtyAsync(cs, participation));
    }

    [Fact]
    public async Task An_event_whose_data_cannot_be_read_is_skipped_and_the_next_one_is_applied()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;
        var broken = Reports(incident, participation, "sim-1", Report(1, 10)) with { Data = JsonSerializer.SerializeToElement(new { unexpected = true }) };

        await bus.PublishAsync(broken);
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(2, 14)));

        await WaitForPointsAsync(factory.ConnectionString, participation, 1);
    }

    // ---- dirty buckets (ADR-0018 rule 8) ----

    [Fact]
    public async Task New_points_mark_the_buckets_from_the_second_kept_point_before_to_the_second_kept_point_after()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;
        var cs = factory.ConnectionString;

        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(1, 10), Report(2, 310), Report(3, 610)));
        await WaitForPointsAsync(cs, participation, 3);
        Assert.Equal([B0, B0.AddSeconds(300), B0.AddSeconds(600)], await DirtyAsync(cs, participation));

        // The processing cycle clears the marks (S3-06); a late point 10 minutes after the last one marks from the second kept point before it.
        await CountAsync(cs, "WITH d AS (DELETE FROM dirty_buckets WHERE participation_id = @p RETURNING 1) SELECT count(*) FROM d", ("p", participation));
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(4, 1210)));
        await WaitForPointsAsync(cs, participation, 4);

        Assert.Equal([B0.AddSeconds(300), B0.AddSeconds(600), B0.AddSeconds(900), B0.AddSeconds(1200)], await DirtyAsync(cs, participation));
    }

    [Fact]
    public async Task A_late_point_between_existing_points_marks_the_neighbors_on_both_sides()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;
        var cs = factory.ConnectionString;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(1, 10), Report(2, 310), Report(4, 910), Report(5, 1210), Report(6, 1510)));
        await WaitForPointsAsync(cs, participation, 5);
        await CountAsync(cs, "WITH d AS (DELETE FROM dirty_buckets WHERE participation_id = @p RETURNING 1) SELECT count(*) FROM d", ("p", participation));

        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(3, 610)));
        await WaitForPointsAsync(cs, participation, 6);

        // Second kept point before 610 s: 10 s (bucket 0); second kept point after: 1210 s (bucket 1200).
        Assert.Equal([B0, B0.AddSeconds(300), B0.AddSeconds(600), B0.AddSeconds(900), B0.AddSeconds(1200)], await DirtyAsync(cs, participation));
    }

    [Fact]
    public async Task An_excluded_point_still_marks_its_own_bucket()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;

        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(1, 700, accuracyM: 80))); // worse than the rejection threshold (50 m)

        await WaitForPointsAsync(factory.ConnectionString, participation, 1);
        Assert.Equal([B0.AddSeconds(600)], await DirtyAsync(factory.ConnectionString, participation));
    }

    [Fact]
    public async Task A_batch_spanning_several_buckets_marks_every_bucket_in_between()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;

        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(1, 10), Report(2, 1210)));

        await WaitForPointsAsync(factory.ConnectionString, participation, 2);
        Assert.Equal([B0, B0.AddSeconds(300), B0.AddSeconds(600), B0.AddSeconds(900), B0.AddSeconds(1200)], await DirtyAsync(factory.ConnectionString, participation));
    }

    [Fact]
    public async Task A_change_of_the_collection_windows_marks_the_buckets_of_the_changed_period()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;
        var cs = factory.ConnectionString;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(1, 10), Report(2, 310), Report(3, 610), Report(4, 910)));
        await WaitForPointsAsync(cs, participation, 4);
        await CountAsync(cs, "WITH d AS (DELETE FROM dirty_buckets WHERE participation_id = @p RETURNING 1) SELECT count(*) FROM d", ("p", participation));

        // The open window closes at 400 s: coverage after it no longer counts, so the buckets from 400 s to the last point are recomputed.
        await bus.PublishAsync(Participation(incident, participation, 2, [Window(T0.AddHours(-1), T0.AddSeconds(400))]));
        await EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM participations WHERE id = @p AND version = 2", ("p", participation)) == 1, "version 2");

        var dirty = await DirtyAsync(cs, participation);
        Assert.Equal([B0, B0.AddSeconds(300), B0.AddSeconds(600), B0.AddSeconds(900)], dirty); // clipped to the stored track
    }

    [Fact]
    public async Task A_settings_change_marks_nothing()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;
        var cs = factory.ConnectionString;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(1, 10), Report(2, 14)));
        await WaitForPointsAsync(cs, participation, 2);
        await CountAsync(cs, "WITH d AS (DELETE FROM dirty_buckets WHERE participation_id = @p RETURNING 1) SELECT count(*) FROM d", ("p", participation));

        await bus.PublishAsync(Incident(incident, version: 2, history: [Settings(T0), Settings(T0.AddMinutes(1), sweepWidthM: 40)]));
        await EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM incidents WHERE id = @i AND version = 2", ("i", incident)) == 1, "version 2");

        Assert.Empty(await DirtyAsync(cs, participation));
    }

    // ---- restart (AC 2) and NATS down (AC 4) ----

    [Fact]
    public async Task After_a_restart_the_service_resumes_without_duplicates_and_keeps_applying_events()
    {
        var cs = await infra.CreateDatabaseAsync();
        Guid incident;
        Guid participation;
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Telemetry]);
        await using (var first = CoverageFactory.Create(cs, infra.NatsUrl, IdleCycle))
        {
            (var seedBus, incident, participation) = await SeedAsync(first);
            await using var _ = seedBus;
            await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(1, 10), Report(2, 14)));
            await WaitForPointsAsync(cs, participation, 2);
        }

        await using var second = CoverageFactory.Create(cs, infra.NatsUrl, IdleCycle);
        _ = second.Server;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(3, 18)));
        await WaitForPointsAsync(cs, participation, 3);
        await Task.Delay(500);

        Assert.Equal(3, await PointsAsync(cs, participation));
        Assert.Equal(1, await CountAsync(cs, "SELECT count(*) FROM incidents WHERE id = @i", ("i", incident)));
    }

    [Fact]
    public async Task A_new_empty_database_rebuilds_the_read_models_and_the_tracks_from_the_streams()
    {
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Telemetry]);
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        await bus.PublishAsync(Incident(incident));
        await bus.PublishAsync(Participation(incident, participation, 1, [Window(T0.AddHours(-1))]));
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(1, 10), Report(2, 14), Report(3, 18)));

        // A database that never saw these events (a replacement or a restore): its own consumers replay the retained streams.
        await using var fresh = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        _ = fresh.Server;

        await WaitForPointsAsync(fresh.ConnectionString, participation, 3);
        await EventuallyAsync(
            async () => await CountAsync(fresh.ConnectionString, "SELECT (SELECT count(*) FROM incidents WHERE id = @i) + (SELECT count(*) FROM participations WHERE id = @p)", ("i", incident), ("p", participation)) == 2,
            "both read models"); // the two consumers run independently
        Assert.Equal(1, await CountAsync(fresh.ConnectionString, "SELECT count(*) FROM incidents WHERE id = @i", ("i", incident)));
        Assert.Equal(1, await CountAsync(fresh.ConnectionString, "SELECT count(*) FROM participations WHERE id = @p", ("p", participation)));
        Assert.NotEmpty(await DirtyAsync(fresh.ConnectionString, participation));
    }

    [Fact]
    public async Task The_service_starts_and_serves_while_nats_is_down()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, natsUrl: "nats://127.0.0.1:1", extra: IdleCycle);
        using var client = factory.CreateClient();

        using var live = await client.GetAsync(new Uri("/health/live", UriKind.Relative));
        using var ready = await client.GetAsync(new Uri("/health/ready", UriKind.Relative));

        Assert.Equal(HttpStatusCode.OK, live.StatusCode);
        Assert.Equal(HttpStatusCode.OK, ready.StatusCode); // readiness checks the database only (NFR-803)
    }

    [Fact]
    public async Task A_missing_database_configuration_fails_startup_naming_the_key()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: new() { ["Sar:Coverage:Database:ConnectionString"] = string.Empty });

        var error = Assert.Throws<OptionsValidationException>(() => factory.CreateClient());

        Assert.Contains("Sar:Coverage:Database:ConnectionString", string.Join(' ', error.Failures), StringComparison.Ordinal);
    }
}
