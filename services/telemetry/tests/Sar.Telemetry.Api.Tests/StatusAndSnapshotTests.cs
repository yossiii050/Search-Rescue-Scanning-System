using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Telemetry.Infrastructure;
using Sar.Testing;

namespace Sar.Telemetry.Api.Tests;

/// <summary>S2-12: communication status (FR-511), clock-skew flag (FR-507), stream sequence, and the telemetry snapshot (ICD-002 section 4).</summary>
[Collection("infrastructure")]
public sealed class StatusAndSnapshotTests(InfrastructureFixture infra)
{
    private static readonly Uri BatchesUrl = new("/v1/telemetry/batches", UriKind.Relative);

    private static readonly Dictionary<string, string?> NoBackgroundTimer = new() { ["Sar:Telemetry:Monitoring:CheckIntervalSec"] = "3600" };

    private static string Iso(DateTimeOffset t) => t.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture);

    private static StringContent Json(string text) => new(text, Encoding.UTF8, "application/json");

    private static string Batch(Guid participation, DateTimeOffset sentAt, IEnumerable<(long Seq, DateTimeOffset Device, double Lat)> reports, string sourceId = "sim-0001", string sourceType = "simulator") =>
        JsonSerializer.Serialize(new
        {
            batchId = Guid.NewGuid(),
            participationId = participation,
            sourceId,
            sourceType,
            precisionClass = "simulated",
            sentAt = Iso(sentAt),
            reports = reports.Select(r => new { seq = r.Seq, deviceTime = Iso(r.Device), lat = r.Lat, lon = 34.95, horizontalAccuracyM = 5.0 }).ToArray(),
        });

    private static async Task<JsonElement> UploadAsync(TelemetryFactory factory, Guid participation, DateTimeOffset now, IEnumerable<(long, DateTimeOffset, double)> reports, DateTimeOffset? sentAt = null, string sourceId = "sim-0001")
    {
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Principal", "simulator");
        using var response = await client.PostAsync(BatchesUrl, Json(Batch(participation, sentAt ?? now, reports, sourceId)));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();
    }

    private static async Task<int> EvaluateAsync(TelemetryFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<CommStatusEvaluator>().RunOnceAsync(CancellationToken.None);
    }

    private static async Task<List<JsonElement>> EventsAsync(TelemetryFactory factory, Guid incident)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TelemetryDbContext>();
        var payloads = await db.Set<OutboxMessage>().OrderBy(m => m.Seq).Select(m => m.Payload).ToListAsync();
        return [.. payloads.Select(p => JsonDocument.Parse(p).RootElement.Clone()).Where(e => e.GetProperty("incidentid").GetGuid() == incident)];
    }

    private static async Task<JsonElement> SnapshotAsync(TelemetryFactory factory, Guid incident, string principal = "viewer")
    {
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Principal", principal);
        using var response = await client.GetAsync(new Uri($"/v1/c2/incidents/{incident:D}/telemetry-snapshot", UriKind.Relative));
        var text = await response.Content.ReadAsStringAsync();
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var contract = ContractSchemas.Validate("c2", "TelemetrySnapshot", text);
        Assert.True(contract.IsValid, string.Join("; ", contract.Errors));
        return JsonDocument.Parse(text).RootElement.Clone();
    }

    private static IEnumerable<string> Statuses(IEnumerable<JsonElement> events) =>
        events.Where(e => e.GetProperty("type").GetString() == "sar.telemetry.comm-status-changed.v1")
            .Select(e => $"{e.GetProperty("data").GetProperty("previousCommStatus").GetString()}>{e.GetProperty("data").GetProperty("commStatus").GetString()}");

    [Fact]
    public async Task Status_follows_the_silence_ok_then_no_comms_after_t1_then_lost_contact_after_t2_and_new_data_clears_it()
    {
        var fake = new FakeTimeProvider(TestEvents.Now());
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer, time: fake);
        var (incident, participation) = await TestEvents.SeedScanningAsync(factory);
        var start = fake.GetUtcNow();
        await UploadAsync(factory, participation, start, [(0, start - TimeSpan.FromSeconds(1), 31.01)]);

        Assert.Equal(0, await EvaluateAsync(factory)); // right after data: ok
        fake.Advance(TimeSpan.FromSeconds(15));
        Assert.Equal(0, await EvaluateAsync(factory)); // exactly T1 (3 x 5 s, NFR-402): not yet no-comms
        fake.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, await EvaluateAsync(factory)); // FR-511 AC 1: more than T1
        Assert.Equal(0, await EvaluateAsync(factory)); // no repeated event for an unchanged status
        fake.Advance(TimeSpan.FromSeconds(584)); // 600 s of silence in total
        Assert.Equal(0, await EvaluateAsync(factory));
        fake.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, await EvaluateAsync(factory)); // more than T2 (10 min)

        var now = fake.GetUtcNow();
        var result = await UploadAsync(factory, participation, now, [(1, now - TimeSpan.FromSeconds(1), 31.02)]);
        Assert.Equal(1, result.GetProperty("acceptedCount").GetInt32());

        var events = await EventsAsync(factory, incident);
        Assert.Equal(["ok>no-comms", "no-comms>lost-contact", "lost-contact>ok"], Statuses(events)); // FR-511 AC 4: new data clears the status
        // Every telemetry event carries the next sequence of the incident: contiguous, in commit order (ICD-002 section 1).
        Assert.Equal(Enumerable.Range(1, events.Count).Select(i => (long)i), events.Select(e => e.GetProperty("streamseq").GetInt64()));
        foreach (var e in events.Where(e => e.GetProperty("type").GetString()!.Contains("comm-status", StringComparison.Ordinal)))
        {
            Assert.True(ContractSchemas.Validate("events", "EventEnvelope", e.GetRawText()).IsValid);
            var data = ContractSchemas.Validate("events", "CommStatusChangedData", e.GetProperty("data").GetRawText());
            Assert.True(data.IsValid, string.Join("; ", data.Errors));
        }

        // FR-511 AC 2: the event that raises Lost contact carries where the participant was last heard.
        var lost = events.Single(e => e.GetProperty("type").GetString()!.Contains("comm-status", StringComparison.Ordinal)
            && e.GetProperty("data").GetProperty("commStatus").GetString() == "lost-contact");
        Assert.True(lost.GetProperty("data").GetProperty("lastKnownPosition").GetProperty("horizontalAccuracyM").GetDouble() > 0);
    }

    [Fact]
    public async Task Thresholds_are_the_per_incident_settings()
    {
        var fake = new FakeTimeProvider(TestEvents.Now());
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer, time: fake);
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        var settings = new IncidentTelemetrySettings { SamplingIntervalSec = 1, UploadIntervalSec = 2, NoCommsAfterSec = 4, LostContactAfterSec = 9, LowAccuracyThresholdM = 20, LowBatteryPct = 20, CriticalBatteryPct = 10 };
        await TestEvents.ProjectAsync(
            factory,
            TestEvents.Incident(incident, settings: settings),
            TestEvents.Participation(incident, participation, "scanning", [new CollectionWindow { From = fake.GetUtcNow() - TimeSpan.FromMinutes(5) }]));
        var start = fake.GetUtcNow();
        await UploadAsync(factory, participation, start, [(0, start - TimeSpan.FromSeconds(1), 31.0)]);

        fake.Advance(TimeSpan.FromSeconds(5));
        Assert.Equal(1, await EvaluateAsync(factory));
        fake.Advance(TimeSpan.FromSeconds(5));
        Assert.Equal(1, await EvaluateAsync(factory));

        Assert.Equal(["ok>no-comms", "no-comms>lost-contact"], Statuses(await EventsAsync(factory, incident)));
    }

    [Fact]
    public async Task Background_monitor_applies_the_status_on_its_timer_with_the_injected_clock()
    {
        var fake = new FakeTimeProvider(TestEvents.Now());
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: new() { ["Sar:Telemetry:Monitoring:CheckIntervalSec"] = "1" }, time: fake);
        var (incident, participation) = await TestEvents.SeedScanningAsync(factory);
        var start = fake.GetUtcNow();
        await UploadAsync(factory, participation, start, [(0, start - TimeSpan.FromSeconds(1), 31.01)]);

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        while (!Statuses(await EventsAsync(factory, incident)).Any())
        {
            fake.Advance(TimeSpan.FromSeconds(5)); // the monitor's timer follows the fake clock
            await Task.Delay(100, timeout.Token);
        }

        Assert.Equal("ok>no-comms", Statuses(await EventsAsync(factory, incident)).First());
    }

    [Fact]
    public async Task Participant_is_never_removed_automatically_and_ended_participations_are_not_evaluated()
    {
        var fake = new FakeTimeProvider(TestEvents.Now());
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer, time: fake);
        var (incident, participation) = await TestEvents.SeedScanningAsync(factory);
        var (_, neverSent) = (incident, Guid.NewGuid());
        await TestEvents.ProjectAsync(factory, TestEvents.Participation(incident, neverSent, "scanning", [new CollectionWindow { From = fake.GetUtcNow() - TimeSpan.FromMinutes(5) }]));
        var start = fake.GetUtcNow();
        await UploadAsync(factory, participation, start, [(0, start - TimeSpan.FromSeconds(1), 31.01)]);

        fake.Advance(TimeSpan.FromHours(3)); // far beyond T2
        await EvaluateAsync(factory);
        var snapshot = await SnapshotAsync(factory, incident);

        // FR-511: still listed, with Lost contact and its last known position; a participant without any data is listed too, as ok.
        var items = snapshot.GetProperty("participants").EnumerateArray().ToDictionary(i => i.GetProperty("participationId").GetGuid());
        Assert.Equal(2, items.Count);
        Assert.Equal("lost-contact", items[participation].GetProperty("commStatus").GetString());
        Assert.True(items[participation].TryGetProperty("position", out _));
        Assert.Equal("ok", items[neverSent].GetProperty("commStatus").GetString());
        Assert.False(items[neverSent].TryGetProperty("lastDataReceivedAt", out _));
        Assert.False(items[neverSent].TryGetProperty("position", out _));

        // After check-out the participation is no longer evaluated: its status stays as it was.
        await TestEvents.ProjectAsync(factory, TestEvents.Participation(incident, participation, "checked-out", [new CollectionWindow { From = start - TimeSpan.FromMinutes(5), To = start }], endedAt: start, version: 2));
        fake.Advance(TimeSpan.FromDays(1));
        var before = (await EventsAsync(factory, incident)).Count;
        await EvaluateAsync(factory);
        Assert.Equal(before, (await EventsAsync(factory, incident)).Count);
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TelemetryDbContext>();
        Assert.Equal(2, await db.Participations.CountAsync(p => p.IncidentId == incident)); // nothing was deleted
    }

    [Fact]
    public async Task Snapshot_as_of_seq_equals_the_highest_committed_sequence_and_shows_the_latest_position_by_device_time()
    {
        var fake = new FakeTimeProvider(TestEvents.Now());
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer, time: fake);
        var (incident, participation) = await TestEvents.SeedScanningAsync(factory);
        var start = fake.GetUtcNow();

        var empty = await SnapshotAsync(factory, incident);
        Assert.Equal(0, empty.GetProperty("asOfSeq").GetInt64()); // nothing published yet

        await UploadAsync(factory, participation, start, [(1, start - TimeSpan.FromSeconds(10), 31.020), (2, start - TimeSpan.FromSeconds(5), 31.030)]);
        await UploadAsync(factory, participation, start, [(0, start - TimeSpan.FromSeconds(60), 31.010)]); // late report: older than the position held
        fake.Advance(TimeSpan.FromSeconds(30));
        await EvaluateAsync(factory); // no-comms event

        var events = await EventsAsync(factory, incident);
        var snapshot = await SnapshotAsync(factory, incident);

        Assert.Equal(events.Max(e => e.GetProperty("streamseq").GetInt64()), snapshot.GetProperty("asOfSeq").GetInt64());
        Assert.Equal(3, snapshot.GetProperty("asOfSeq").GetInt64()); // two reports-accepted events and one comm-status-changed
        var item = snapshot.GetProperty("participants")[0];
        Assert.Equal("no-comms", item.GetProperty("commStatus").GetString());
        Assert.Equal(31.030, item.GetProperty("position").GetProperty("lat").GetDouble()); // FR-506 AC 2: the late report did not move the position back
        Assert.Equal("simulator", item.GetProperty("position").GetProperty("sourceType").GetString());
        Assert.False(item.GetProperty("position").GetProperty("lowAccuracy").GetBoolean());
        Assert.Equal(Iso(start), item.GetProperty("lastDataReceivedAt").GetString());
    }

    [Fact]
    public async Task Sequences_stay_contiguous_per_incident_across_a_service_restart()
    {
        var connectionString = await infra.CreateDatabaseAsync();
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        var other = Guid.NewGuid();
        var now = TestEvents.Now();

        await using (var first = TelemetryFactory.Create(connectionString, infra.NatsUrl, NoBackgroundTimer))
        {
            await TestEvents.ProjectAsync(first, TestEvents.Incident(incident), TestEvents.Participation(incident, participation, "scanning", [new CollectionWindow { From = now - TimeSpan.FromMinutes(10) }]));
            await UploadAsync(first, participation, now, [(0, now - TimeSpan.FromSeconds(3), 31.0)]);
            await UploadAsync(first, participation, now, [(1, now - TimeSpan.FromSeconds(2), 31.0)]);
        }

        await using (var second = TelemetryFactory.Create(connectionString, infra.NatsUrl, NoBackgroundTimer))
        {
            _ = second.Server;
            await UploadAsync(second, participation, now, [(2, now - TimeSpan.FromSeconds(1), 31.0)]);
            await TestEvents.ProjectAsync(second, TestEvents.Incident(other), TestEvents.Participation(other, Guid.NewGuid(), "scanning", [new CollectionWindow { From = now - TimeSpan.FromMinutes(10) }]));

            var events = await EventsAsync(second, incident);
            Assert.Equal([1L, 2L, 3L], events.Select(e => e.GetProperty("streamseq").GetInt64()));
            Assert.Equal(3, (await SnapshotAsync(second, incident)).GetProperty("asOfSeq").GetInt64());
            Assert.Equal(0, (await SnapshotAsync(second, other)).GetProperty("asOfSeq").GetInt64()); // sequences are per incident
        }
    }

    [Fact]
    public async Task Clock_skew_flags_the_source_while_its_reports_are_still_accepted_and_clears_when_the_clock_is_right()
    {
        var fake = new FakeTimeProvider(TestEvents.Now());
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer, time: fake);
        var (incident, participation) = await TestEvents.SeedScanningAsync(factory);
        var now = fake.GetUtcNow();

        // The device believes it is 5 minutes earlier than the server (sentAt), but its report times are plausible.
        var skewed = await UploadAsync(factory, participation, now, [(0, now - TimeSpan.FromSeconds(2), 31.0)], sentAt: now - TimeSpan.FromMinutes(5));
        Assert.Equal(1, skewed.GetProperty("acceptedCount").GetInt32()); // FR-507 AC 2: still accepted

        var flagged = (await EventsAsync(factory, incident)).Single(e => e.GetProperty("type").GetString() == "sar.telemetry.source-flagged.v1");
        Assert.Equal("clock-skew", flagged.GetProperty("data").GetProperty("flag").GetString());
        Assert.True(flagged.GetProperty("data").GetProperty("active").GetBoolean());
        Assert.Equal(300, flagged.GetProperty("data").GetProperty("details").GetProperty("skewSeconds").GetDouble());
        Assert.True(ContractSchemas.Validate("events", "SourceFlaggedData", flagged.GetProperty("data").GetRawText()).IsValid);

        var snapshot = await SnapshotAsync(factory, incident);
        Assert.Equal("clock-skew", snapshot.GetProperty("participants")[0].GetProperty("sourceFlags")[0].GetString()); // FR-507 AC 1

        // A second skewed batch does not raise the flag again; another source cannot clear it.
        await UploadAsync(factory, participation, now, [(1, now - TimeSpan.FromSeconds(1), 31.0)], sentAt: now - TimeSpan.FromMinutes(5));
        await UploadAsync(factory, participation, now, [(0, now - TimeSpan.FromSeconds(1), 31.0)], sentAt: now, sourceId: "other-source");
        Assert.Single(await EventsAsync(factory, incident), e => e.GetProperty("type").GetString() == "sar.telemetry.source-flagged.v1");

        // The same source with a right clock clears it.
        await UploadAsync(factory, participation, now, [(2, now - TimeSpan.FromSeconds(1), 31.0)], sentAt: now);
        var sourceEvents = (await EventsAsync(factory, incident)).Where(e => e.GetProperty("type").GetString() == "sar.telemetry.source-flagged.v1").ToList();
        Assert.Equal(2, sourceEvents.Count);
        Assert.False(sourceEvents[1].GetProperty("data").GetProperty("active").GetBoolean());
        Assert.False((await SnapshotAsync(factory, incident)).GetProperty("participants")[0].TryGetProperty("sourceFlags", out _));
    }

    [Fact]
    public async Task Snapshot_is_refused_without_c2_view_and_for_unknown_incidents()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (incident, _) = await TestEvents.SeedScanningAsync(factory);
        using var client = factory.CreateClient();

        client.DefaultRequestHeaders.Add("X-Dev-Principal", TestEvents.OwnerId.ToString());
        using var forbidden = await client.GetAsync(new Uri($"/v1/c2/incidents/{incident:D}/telemetry-snapshot", UriKind.Relative));
        using var anonymous = await factory.CreateClient().GetAsync(new Uri($"/v1/c2/incidents/{incident:D}/telemetry-snapshot", UriKind.Relative));
        using var viewerClient = factory.CreateClient();
        viewerClient.DefaultRequestHeaders.Add("X-Dev-Principal", "viewer");
        using var unknown = await viewerClient.GetAsync(new Uri($"/v1/c2/incidents/{Guid.NewGuid():D}/telemetry-snapshot", UriKind.Relative));

        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
    }

    [Fact]
    public async Task Comm_status_and_flags_are_identical_for_phone_and_simulator_sources()
    {
        var fake = new FakeTimeProvider(TestEvents.Now());
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer, time: fake);
        var incident = Guid.NewGuid();
        var sim = Guid.NewGuid();
        var phone = Guid.NewGuid();
        var windows = new[] { new CollectionWindow { From = fake.GetUtcNow() - TimeSpan.FromMinutes(10) } };
        await TestEvents.ProjectAsync(
            factory,
            TestEvents.Incident(incident),
            TestEvents.Participation(incident, sim, "scanning", windows),
            TestEvents.Participation(incident, phone, "scanning", windows, simulated: false, userId: TestEvents.OwnerId));
        var now = fake.GetUtcNow();
        await UploadAsync(factory, sim, now, [(0, now - TimeSpan.FromSeconds(1), 31.0)]);
        using (var owner = factory.CreateClient())
        {
            owner.DefaultRequestHeaders.Add("X-Dev-Principal", TestEvents.OwnerId.ToString());
            using var response = await owner.PostAsync(BatchesUrl, Json(Batch(phone, now, [(0, now - TimeSpan.FromSeconds(1), 31.0)], "phone-1", "phone")));
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        }

        fake.Advance(TimeSpan.FromSeconds(20));
        await EvaluateAsync(factory);

        var items = (await SnapshotAsync(factory, incident)).GetProperty("participants").EnumerateArray().ToDictionary(i => i.GetProperty("participationId").GetGuid());
        Assert.Equal("no-comms", items[sim].GetProperty("commStatus").GetString());
        Assert.Equal("no-comms", items[phone].GetProperty("commStatus").GetString()); // FR-501 AC 2: statuses do not depend on the source type
    }
}
