using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Testing;
using static Sar.Coverage.Api.Tests.TestEvents;

namespace Sar.Coverage.Api.Tests;

/// <summary>S3-07 (#94): raw tracks with exclusion statuses (ICD-002 section 4.2; FR-603 AC 3, FR-604 AC 2, FR-611 AC 1).</summary>
[Collection("infrastructure")]
public sealed class TracksTests(InfrastructureFixture infra)
{
    /// <summary>The raw-track view reads the stored track; the processing cycle is not needed.</summary>
    private static Dictionary<string, string?> IdleCycle => new() { ["Sar:Coverage:CycleIntervalSec"] = "3000" };

    private NatsEventBus NewBus() => new(Options.Create(new MessagingOptions { Url = infra.NatsUrl }), NullLogger<NatsEventBus>.Instance);

    private async Task<(NatsEventBus Bus, Guid Incident, Guid Participation)> SeedAsync(CoverageFactory factory, IReadOnlyList<CollectionWindow>? windows = null)
    {
        var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Telemetry]);
        _ = factory.Server;
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        await bus.PublishAsync(Incident(incident));
        await bus.PublishAsync(Participation(incident, participation, 1, windows ?? [Window(T0.AddHours(-1))]));
        await EventuallyAsync(
            async () => await CountAsync(factory.ConnectionString, "SELECT (SELECT count(*) FROM incidents WHERE id = @i) + (SELECT count(*) FROM participations WHERE id = @p)", ("i", incident), ("p", participation)) == 2,
            "the read models");
        return (bus, incident, participation);
    }

    private static Task WaitForPointsAsync(string cs, Guid participation, long expected) =>
        EventuallyAsync(async () => await CountAsync(cs, "SELECT count(*) FROM track_points WHERE participation_id = @p", ("p", participation)) == expected, $"{expected} points");

    private static async Task<(HttpStatusCode Status, JsonElement Body)> GetAsync(CoverageFactory factory, string url, string? principal = "viewer")
    {
        using var client = factory.CreateClient();
        if (principal is not null)
        {
            client.DefaultRequestHeaders.Add("X-Dev-Principal", principal);
        }

        using var response = await client.GetAsync(new Uri(url, UriKind.Relative));
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone());
    }

    /// <summary>The report as received just now: the cursor ignores participations that have been quiet for 5 minutes (CursorStaleAfter).</summary>
    private static AcceptedReport Fresh(AcceptedReport report) => report with { ReceivedAt = DateTimeOffset.UtcNow };

    private static string Time(DateTimeOffset value) => Uri.EscapeDataString(value.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture));

    private static string TracksUrl(Guid incident, string query = "") => $"/v1/c2/incidents/{incident:D}/tracks{query}";

    private static JsonElement PointAt(JsonElement track, double secondsFromT0) =>
        track.GetProperty("points").EnumerateArray().Single(p => p.GetProperty("deviceTime").GetDateTimeOffset() == T0.AddSeconds(secondsFromT0));

    private static string? Segment(JsonElement point) => point.TryGetProperty("segmentFromPrevious", out var s) ? s.GetString() : null;

    /// <summary>A scripted track with every exclusion kind (collection windows: closed from 100 s to 130 s).</summary>
    private static AcceptedReport[] ScriptedTrack() =>
    [
        Report(1, 10, eastM: 0),
        Report(2, 14, eastM: 5),
        Report(3, 18, eastM: 10, accuracyM: 30, lowAccuracy: true),   // between the low-accuracy and rejection thresholds
        Report(4, 22, eastM: 15, accuracyM: 80),                      // worse than the rejection threshold (50 m)
        Report(5, 26, eastM: 3000),                                   // a single impossible jump
        Report(6, 30, eastM: 20),
        Report(7, 34, eastM: 100),                                    // 20 m/s: faster than on foot
        Report(8, 38, eastM: 105),
        Report(9, 110, eastM: 110),                                   // inside the closed window
        Report(10, 300, eastM: 115),                                  // 262 s after the previous kept point: a gap
    ];

    // ---- AC 1 and AC 4 ----

    [Fact]
    public async Task Every_point_and_segment_of_a_scripted_track_has_the_expected_status_and_the_response_validates()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory, [Window(T0.AddHours(-1), T0.AddSeconds(100)), Window(T0.AddSeconds(130))]);
        await using var _ = bus;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", ScriptedTrack()));
        await WaitForPointsAsync(factory.ConnectionString, participation, 10);

        var (status, body) = await GetAsync(factory, TracksUrl(incident));

        Assert.Equal(HttpStatusCode.OK, status);
        var validation = ContractSchemas.Validate("c2", "TracksResponse", body.GetRawText());
        Assert.True(validation.IsValid, string.Join("; ", validation.Errors));
        var track = Assert.Single(body.GetProperty("tracks").EnumerateArray());
        Assert.Equal(participation, track.GetProperty("participationId").GetGuid());
        Assert.Equal(10, track.GetProperty("points").GetArrayLength()); // FR-611 AC 1: every received report is shown

        (double Seconds, string Status, string? Segment)[] expected =
        [
            (10, "used", null),                       // the first kept point has no segment
            (14, "used", "coverage"),
            (18, "low-accuracy", "coverage"),         // FR-605
            (22, "excluded-accuracy", null),          // FR-603 AC 1 and AC 3
            (26, "excluded-jump", null),              // FR-603 AC 2 and AC 3
            (30, "used", "coverage"),                 // the segment skips the excluded points
            (34, "used", "over-foot-speed"),          // FR-604 AC 1 and AC 2
            (38, "used", "coverage"),
            (110, "outside-window", null),            // FR-601 AC 2
            (300, "used", "gap"),                     // FR-606 AC 1
        ];
        foreach (var (seconds, expectedStatus, expectedSegment) in expected)
        {
            var point = PointAt(track, seconds);
            Assert.Equal(expectedStatus, point.GetProperty("status").GetString());
            Assert.Equal(expectedSegment, Segment(point));
        }

        // Points are in ascending device time and carry the reported accuracy.
        var times = track.GetProperty("points").EnumerateArray().Select(p => p.GetProperty("deviceTime").GetDateTimeOffset()).ToList();
        Assert.Equal(times.Order(), times);
        Assert.Equal(80, PointAt(track, 22).GetProperty("horizontalAccuracyM").GetDouble());
    }

    [Fact]
    public async Task An_incident_without_points_has_no_tracks_but_a_next_from_time()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, _) = await SeedAsync(factory);
        await using var _1 = bus;

        var (status, body) = await GetAsync(factory, TracksUrl(incident));

        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(0, body.GetProperty("tracks").GetArrayLength());
        Assert.True(body.TryGetProperty("nextFromTime", out _));
        Assert.True(ContractSchemas.Validate("c2", "TracksResponse", body.GetRawText()).IsValid);
    }

    // ---- AC 2: filters and nextFromTime ----

    [Fact]
    public async Task The_participation_filter_limits_the_tracks_and_is_repeatable()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, first) = await SeedAsync(factory);
        await using var _ = bus;
        var second = Guid.NewGuid();
        var third = Guid.NewGuid();
        await bus.PublishAsync(Participation(incident, second, 1, [Window(T0.AddHours(-1))]));
        await bus.PublishAsync(Participation(incident, third, 1, [Window(T0.AddHours(-1))]));
        await bus.PublishAsync(Reports(incident, first, "sim-1", Report(1, 10), Report(2, 14)));
        await bus.PublishAsync(Reports(incident, second, "sim-2", Report(1, 10), Report(2, 14)));
        await bus.PublishAsync(Reports(incident, third, "sim-3", Report(1, 10), Report(2, 14)));
        foreach (var p in new[] { first, second, third })
        {
            await WaitForPointsAsync(factory.ConnectionString, p, 2);
        }

        var (_, all) = await GetAsync(factory, TracksUrl(incident));
        var (_, one) = await GetAsync(factory, TracksUrl(incident, $"?participationId={second}"));
        var (_, two) = await GetAsync(factory, TracksUrl(incident, $"?participationId={first}&participationId={third}"));
        var (_, none) = await GetAsync(factory, TracksUrl(incident, $"?participationId={Guid.NewGuid()}"));

        static List<Guid> Ids(JsonElement body) => [.. body.GetProperty("tracks").EnumerateArray().Select(t => t.GetProperty("participationId").GetGuid()).Order()];
        Assert.Equal(new[] { first, second, third }.Order(), Ids(all));
        Assert.Equal([second], Ids(one));
        Assert.Equal(new[] { first, third }.Order(), Ids(two));
        Assert.Empty(Ids(none));
    }

    [Fact]
    public async Task The_from_time_filter_returns_later_points_with_statuses_computed_from_the_whole_track()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory, [Window(T0.AddHours(-1), T0.AddSeconds(100)), Window(T0.AddSeconds(130))]);
        await using var _ = bus;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", ScriptedTrack()));
        await WaitForPointsAsync(factory.ConnectionString, participation, 10);

        var (status, body) = await GetAsync(factory, TracksUrl(incident, $"?fromTime={Time(T0.AddSeconds(34))}"));

        Assert.Equal(HttpStatusCode.OK, status);
        var track = Assert.Single(body.GetProperty("tracks").EnumerateArray());
        var points = track.GetProperty("points").EnumerateArray().ToList();
        Assert.Equal(4, points.Count); // 34, 38, 110, 300
        Assert.Equal(T0.AddSeconds(34), points[0].GetProperty("deviceTime").GetDateTimeOffset());
        Assert.Equal("over-foot-speed", Segment(points[0])); // the previous kept point lies before fromTime and still counts
        Assert.Equal("gap", Segment(points[3]));
    }

    [Fact]
    public async Task A_from_time_after_the_last_point_returns_no_track_and_the_same_next_from_time()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(1, 10), Report(2, 14)));
        await WaitForPointsAsync(factory.ConnectionString, participation, 2);
        var (status, body) = await GetAsync(factory, TracksUrl(incident, $"?fromTime={Time(T0.AddSeconds(500))}"));

        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(0, body.GetProperty("tracks").GetArrayLength());
        Assert.Equal(T0.AddSeconds(500), body.GetProperty("nextFromTime").GetDateTimeOffset());
    }

    [Fact]
    public async Task Next_from_time_re_covers_the_points_whose_status_can_still_change()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Fresh(Report(1, 10, eastM: 0)), Fresh(Report(2, 14, eastM: 5)), Fresh(Report(3, 18, eastM: 5000))));
        await WaitForPointsAsync(factory.ConnectionString, participation, 3);

        // The last point looks like an impossible jump while no later point exists.
        var (_, first) = await GetAsync(factory, TracksUrl(incident));
        var firstTrack = Assert.Single(first.GetProperty("tracks").EnumerateArray());
        Assert.Equal("excluded-jump", PointAt(firstTrack, 18).GetProperty("status").GetString());
        var next = first.GetProperty("nextFromTime").GetDateTimeOffset();
        Assert.Equal(T0.AddSeconds(10), next); // the second-to-last kept point: everything from there on can still change

        // The next report shows that the track really moved there: the point is used.
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Fresh(Report(4, 22, eastM: 5005))));
        await WaitForPointsAsync(factory.ConnectionString, participation, 4);
        var (_, refreshed) = await GetAsync(factory, TracksUrl(incident, $"?fromTime={Time(next)}"));

        var track = Assert.Single(refreshed.GetProperty("tracks").EnumerateArray());
        var changed = PointAt(track, 18);
        Assert.Equal("used", changed.GetProperty("status").GetString());
        Assert.Equal("gap", Segment(changed));
        Assert.Equal([10d, 14d, 18d, 22d], track.GetProperty("points").EnumerateArray().Select(p => (p.GetProperty("deviceTime").GetDateTimeOffset() - T0).TotalSeconds));
    }

    // ---- AC 3: authorization; lookup; malformed requests ----

    [Fact]
    public async Task The_endpoint_requires_c2_view()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, _) = await SeedAsync(factory);
        await using var _1 = bus;

        var (anonymous, _) = await GetAsync(factory, TracksUrl(incident), principal: null);
        var (casual, _) = await GetAsync(factory, TracksUrl(incident), principal: "casual");
        var (viewer, _) = await GetAsync(factory, TracksUrl(incident), principal: "viewer");

        Assert.Equal(HttpStatusCode.Unauthorized, anonymous);
        Assert.Equal(HttpStatusCode.Forbidden, casual);
        Assert.Equal(HttpStatusCode.OK, viewer);
    }

    [Fact]
    public async Task An_unknown_incident_is_404_and_a_malformed_filter_is_400()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, _) = await SeedAsync(factory);
        await using var _1 = bus;

        var (unknown, unknownBody) = await GetAsync(factory, TracksUrl(Guid.NewGuid()));
        var (badParticipation, badParticipationBody) = await GetAsync(factory, TracksUrl(incident, "?participationId=not-a-guid"));
        var (badTime, badTimeBody) = await GetAsync(factory, TracksUrl(incident, "?fromTime=yesterday"));

        Assert.Equal(HttpStatusCode.NotFound, unknown);
        Assert.Equal("incident.not-found", unknownBody.GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.BadRequest, badParticipation);
        Assert.Equal("request.schema-invalid", badParticipationBody.GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.BadRequest, badTime);
        Assert.Equal("request.schema-invalid", badTimeBody.GetProperty("reasonCode").GetString());
    }

    [Fact]
    public async Task The_tracks_of_one_incident_never_contain_points_of_another()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incidentA, participationA) = await SeedAsync(factory);
        await using var _ = bus;
        var incidentB = Guid.NewGuid();
        var participationB = Guid.NewGuid();
        await bus.PublishAsync(Incident(incidentB));
        await bus.PublishAsync(Participation(incidentB, participationB, 1, [Window(T0.AddHours(-1))]));
        await bus.PublishAsync(Reports(incidentA, participationA, "sim-a", Report(1, 10), Report(2, 14)));
        await bus.PublishAsync(Reports(incidentB, participationB, "sim-b", Report(1, 10), Report(2, 14), Report(3, 18)));
        await WaitForPointsAsync(factory.ConnectionString, participationA, 2);
        await WaitForPointsAsync(factory.ConnectionString, participationB, 3);

        var (_, a) = await GetAsync(factory, TracksUrl(incidentA, $"?participationId={participationB}")); // another incident's participation is not found here

        Assert.Equal(0, a.GetProperty("tracks").GetArrayLength());
        var (_, all) = await GetAsync(factory, TracksUrl(incidentA));
        Assert.Equal(participationA, Assert.Single(all.GetProperty("tracks").EnumerateArray()).GetProperty("participationId").GetGuid());
    }

    // ---- the incremental cursor ----

    [Fact]
    public async Task Next_from_time_is_the_earliest_restart_of_the_participations_and_a_short_track_restarts_at_its_first_point()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, first) = await SeedAsync(factory);
        await using var _ = bus;
        var second = Guid.NewGuid();
        await bus.PublishAsync(Participation(incident, second, 1, [Window(T0.AddHours(-1))]));
        await bus.PublishAsync(Reports(incident, first, "sim-1", Fresh(Report(1, 100)), Fresh(Report(2, 104)), Fresh(Report(3, 108)), Fresh(Report(4, 112))));
        await bus.PublishAsync(Reports(incident, second, "sim-2", Fresh(Report(1, 40)), Fresh(Report(2, 44))));
        await WaitForPointsAsync(factory.ConnectionString, first, 4);
        await WaitForPointsAsync(factory.ConnectionString, second, 2);

        var (_, both) = await GetAsync(factory, TracksUrl(incident));
        var (_, onlyFirst) = await GetAsync(factory, TracksUrl(incident, $"?participationId={first}"));

        Assert.Equal(T0.AddSeconds(40), both.GetProperty("nextFromTime").GetDateTimeOffset()); // the second participation has two kept points: its second-to-last is its first
        Assert.Equal(T0.AddSeconds(108), onlyFirst.GetProperty("nextFromTime").GetDateTimeOffset()); // the second-to-last kept point of four
    }

    [Fact]
    public async Task A_quiet_participation_does_not_pin_next_from_time()
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, quiet) = await SeedAsync(factory);
        await using var _ = bus;
        var active = Guid.NewGuid();
        await bus.PublishAsync(Participation(incident, active, 1, [Window(T0.AddHours(-1))]));
        var longAgo = DateTimeOffset.UtcNow.AddHours(-3);
        await bus.PublishAsync(Reports(incident, quiet, "sim-q", Report(1, 10) with { ReceivedAt = longAgo }, Report(2, 14) with { ReceivedAt = longAgo }));
        var now = DateTimeOffset.UtcNow;
        await bus.PublishAsync(Reports(incident, active, "sim-a", Report(1, 600) with { ReceivedAt = now }, Report(2, 604) with { ReceivedAt = now }));
        await WaitForPointsAsync(factory.ConnectionString, quiet, 2);
        await WaitForPointsAsync(factory.ConnectionString, active, 2);

        var (_, body) = await GetAsync(factory, TracksUrl(incident));

        Assert.Equal(2, body.GetProperty("tracks").GetArrayLength()); // a full load still returns the quiet participation
        Assert.Equal(T0.AddSeconds(600), body.GetProperty("nextFromTime").GetDateTimeOffset()); // but only the active one holds the cursor
    }

    // ---- query parsing ----

    [Theory]
    [InlineData("2026-11-25T08:00:30Z")]
    [InlineData("2026-11-25T08:00:30.0000000Z")]
    [InlineData("2026-11-25T10:00:30%2B02:00")]
    [InlineData("2026-11-25T08:00:30.000%2B00:00")]
    public async Task A_from_time_in_any_rfc_3339_precision_and_offset_is_accepted_and_read_as_utc(string fromTime)
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, participation) = await SeedAsync(factory);
        await using var _ = bus;
        await bus.PublishAsync(Reports(incident, participation, "sim-1", Report(1, 10), Report(2, 30), Report(3, 50)));
        await WaitForPointsAsync(factory.ConnectionString, participation, 3);

        var (status, body) = await GetAsync(factory, TracksUrl(incident, $"?fromTime={fromTime}"));

        Assert.Equal(HttpStatusCode.OK, status);
        var points = Assert.Single(body.GetProperty("tracks").EnumerateArray()).GetProperty("points");
        Assert.Equal([30d, 50d], points.EnumerateArray().Select(p => (p.GetProperty("deviceTime").GetDateTimeOffset() - T0).TotalSeconds)); // 08:00:30 is inclusive
    }

    [Theory]
    [InlineData("?fromTime=")]
    [InlineData("?fromTime=2026-11-25T08:00:30")] // no offset: not an RFC 3339 date-time
    [InlineData("?fromTime=2026-11-25")]
    [InlineData("?fromTime=Tue,%2025%20Nov%202026%2008:00:30%20GMT")]
    [InlineData("?fromTime=2026-11-25T08:00:30Z&fromTime=2026-11-25T08:00:31Z")]
    [InlineData("?participationId=")]
    public async Task A_from_time_that_is_not_one_rfc_3339_date_time_or_an_empty_id_is_400(string query)
    {
        await using var factory = await CoverageFactory.CreateAsync(infra, extra: IdleCycle);
        var (bus, incident, _) = await SeedAsync(factory);
        await using var _1 = bus;

        var (status, body) = await GetAsync(factory, TracksUrl(incident, query));

        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.Equal("request.schema-invalid", body.GetProperty("reasonCode").GetString());
    }
}
