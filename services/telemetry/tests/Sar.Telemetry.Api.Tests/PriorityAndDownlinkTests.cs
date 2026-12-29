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
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Telemetry.Api.Tests;

/// <summary>S7-07: the priority channel (ICD-001 section 3, FR-508) and the replicated downlink (ICD-001 section 4, ADR-0005, FR-509).</summary>
[Collection("infrastructure")]
public sealed class PriorityAndDownlinkTests(InfrastructureFixture infra)
{
    private static readonly Dictionary<string, string?> NoBackgroundTimer = new() { ["Sar:Telemetry:Monitoring:CheckIntervalSec"] = "3600" };

    private static string Iso(DateTimeOffset t) => t.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture);

    private static StringContent Json(string text) => new(text, Encoding.UTF8, "application/json");

    private static string PriorityEvent(Guid eventId, Guid participation, string type = "sos", DateTimeOffset? deviceTime = null, object? payload = null, double? battery = null) =>
        JsonSerializer.Serialize(new Dictionary<string, object?>
        {
            ["eventId"] = eventId,
            ["participationId"] = participation,
            ["sourceId"] = "sim-0001",
            ["sourceType"] = "simulator",
            ["type"] = type,
            ["deviceTime"] = Iso(deviceTime ?? TestEvents.Now()),
            ["position"] = new { lat = 31.01, lon = 34.95, horizontalAccuracyM = 5.0 },
            ["batteryPct"] = battery,
            ["payload"] = payload,
        }.Where(p => p.Value is not null).ToDictionary(p => p.Key, p => p.Value));

    private static async Task<(HttpStatusCode Status, JsonElement Body)> SendAsync(TelemetryFactory factory, HttpMethod method, string url, string? body = null, string principal = "simulator")
    {
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Principal", principal);
        using var request = new HttpRequestMessage(method, new Uri(url, UriKind.Relative));
        if (body is not null)
        {
            request.Content = Json(body);
        }

        using var response = await client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone());
    }

    private static Task<(HttpStatusCode Status, JsonElement Body)> PostEventAsync(TelemetryFactory factory, string body, string principal = "simulator") =>
        SendAsync(factory, HttpMethod.Post, "/v1/telemetry/priority-events", body, principal);

    private static async Task<List<EventEnvelope>> OutboxAsync(TelemetryFactory factory, string type)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TelemetryDbContext>();
        var payloads = await db.Set<OutboxMessage>().OrderBy(m => m.Seq).Select(m => m.Payload).ToListAsync();
        return [.. payloads.Select(p => JsonSerializer.Deserialize<EventEnvelope>(p, ContractJson.Options)!).Where(e => e.Type == type)];
    }

    private static EventEnvelope Removed(Guid incident, Guid participation, long seq)
    {
        var envelope = Enqueued(incident, participation, seq);
        return envelope with
        {
            Id = Guid.NewGuid(),
            Data = JsonSerializer.SerializeToElement(
                new DownlinkEnqueuedData
                {
                    ParticipationId = participation,
                    Message = new DownlinkParticipationRemoved
                    {
                        RecipientSeq = seq,
                        MessageId = Guid.NewGuid(),
                        CreatedAt = TestEvents.Now(),
                        RequiresAck = false,
                    },
                },
                ContractJson.Options),
        };
    }

    private static EventEnvelope Enqueued(Guid incident, Guid participation, long seq, Guid? messageId = null, bool requiresAck = false) => new()
    {
        Id = Guid.NewGuid(),
        Type = "sar.operations.downlink-enqueued.v1",
        Source = "operations",
        Time = TestEvents.Now(),
        IncidentId = incident,
        Data = JsonSerializer.SerializeToElement(
            new DownlinkEnqueuedData
            {
                ParticipationId = participation,
                Message = new DownlinkFieldNotification
                {
                    RecipientSeq = seq,
                    MessageId = messageId ?? Guid.NewGuid(),
                    CreatedAt = TestEvents.Now(),
                    RequiresAck = requiresAck,
                    Payload = new FieldNotificationPayload { Code = "team-assigned", Refs = new FieldNotificationRefs() },
                },
            },
            ContractJson.Options),
    };

    private static async Task ReplicateAsync(TelemetryFactory factory, params EventEnvelope[] events)
    {
        foreach (var envelope in events)
        {
            await using var scope = factory.Services.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<DownlinkProjector>().ProjectAsync(envelope, CancellationToken.None);
        }
    }

    private static string AckBody(Guid participation, long through, params Guid[] userAcknowledged) =>
        JsonSerializer.Serialize(userAcknowledged.Length == 0
            ? new Dictionary<string, object> { ["participationId"] = participation, ["throughSeq"] = through }
            : new Dictionary<string, object> { ["participationId"] = participation, ["throughSeq"] = through, ["userAcknowledgedMessageIds"] = userAcknowledged });

    private static string Seqs(JsonElement downlink) => string.Join(",", downlink.GetProperty("messages").EnumerateArray().Select(m => m.GetProperty("recipientSeq").GetInt64()));

    // AC 1 (NFR-802, NFR-303): persisted before 202, a repeated event id returns the original response.
    [Fact]
    public async Task Priority_event_is_stored_with_202_and_a_repeat_returns_the_original_response_without_a_second_event()
    {
        var fake = new FakeTimeProvider(TestEvents.Now());
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer, time: fake);
        var (incident, participation) = await TestEvents.SeedScanningAsync(factory);
        var eventId = Guid.NewGuid();
        var body = PriorityEvent(eventId, participation, "sos", payload: new { text = "help" });

        var (status, first) = await PostEventAsync(factory, body);
        Assert.Equal(HttpStatusCode.Accepted, status);
        Assert.True(ContractSchemas.Validate("location", "PriorityEventResult", first.GetRawText()).IsValid);
        Assert.Equal("received", first.GetProperty("status").GetString());
        Assert.Equal(eventId, first.GetProperty("eventId").GetGuid());

        fake.Advance(TimeSpan.FromMinutes(3));
        var (repeatStatus, repeat) = await PostEventAsync(factory, body);
        Assert.Equal(HttpStatusCode.Accepted, repeatStatus);
        Assert.Equal(first.GetProperty("receivedAt").GetString(), repeat.GetProperty("receivedAt").GetString()); // the original, not a new receive time

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<TelemetryDbContext>();
            Assert.Equal(1, await db.PriorityEvents.CountAsync());
        }

        var published = Assert.Single(await OutboxAsync(factory, "sar.telemetry.priority-event-received.v1"));
        Assert.Equal(incident, published.IncidentId);
        Assert.Equal("sos", published.Data.GetProperty("type").GetString());
        Assert.Equal("help", published.Data.GetProperty("payload").GetProperty("text").GetString());
        Assert.Equal(first.GetProperty("receivedAt").GetString(), published.Data.GetProperty("receivedAt").GetString());
    }

    [Fact]
    public async Task Priority_event_schema_violations_authorization_and_id_reuse_are_rejected()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var (_, other) = await TestEvents.SeedScanningAsync(factory);

        // Negative: unknown type, false-alarm-cancel without cancelsEventId, missing event id.
        var unknown = await PostEventAsync(factory, PriorityEvent(Guid.NewGuid(), participation, "teleport"));
        Assert.Equal(HttpStatusCode.BadRequest, unknown.Status);
        Assert.Equal("event.schema-invalid", unknown.Body.GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.BadRequest, (await PostEventAsync(factory, PriorityEvent(Guid.NewGuid(), participation, "false-alarm-cancel"))).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await PostEventAsync(factory, "{\"type\":\"sos\"}")).Status);
        Assert.Equal(HttpStatusCode.Accepted, (await PostEventAsync(factory, PriorityEvent(Guid.NewGuid(), participation, "false-alarm-cancel", payload: new { cancelsEventId = Guid.NewGuid() }))).Status);

        // An unknown participation is retryable (eventually consistent read model), a viewer cannot upload, and a stranger does not own a real one.
        Assert.Equal(HttpStatusCode.NotFound, (await PostEventAsync(factory, PriorityEvent(Guid.NewGuid(), Guid.NewGuid()))).Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await PostEventAsync(factory, PriorityEvent(Guid.NewGuid(), participation), "viewer")).Status);
        using (var anonymous = factory.CreateClient())
        {
            using var denied = await anonymous.PostAsync(new Uri("/v1/telemetry/priority-events", UriKind.Relative), Json(PriorityEvent(Guid.NewGuid(), participation)));
            Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        }

        // The same event id for another participation is a conflict and never returns the other's response.
        var eventId = Guid.NewGuid();
        Assert.Equal(HttpStatusCode.Accepted, (await PostEventAsync(factory, PriorityEvent(eventId, participation))).Status);
        var conflict = await PostEventAsync(factory, PriorityEvent(eventId, other));
        Assert.Equal(HttpStatusCode.Conflict, conflict.Status);
        Assert.Equal("event.id-conflict", conflict.Body.GetProperty("reasonCode").GetString());
    }

    [Fact]
    public async Task Real_participation_priority_event_requires_the_owner()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory, simulated: false, mode: "real", userId: TestEvents.OwnerId);
        var body = PriorityEvent(Guid.NewGuid(), participation);

        var stranger = await PostEventAsync(factory, body, TestEvents.StrangerId.ToString("D"));
        Assert.Equal(HttpStatusCode.Forbidden, stranger.Status);
        Assert.Equal("participation.not-owned", stranger.Body.GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.Accepted, (await PostEventAsync(factory, body, TestEvents.OwnerId.ToString("D"))).Status);
    }

    // AC 6 (FR-511 AC 3): silence after a Battery critical event is probably-battery-depleted instead of lost-contact; new data clears it.
    [Fact]
    public async Task Silence_after_battery_critical_is_probably_battery_depleted_instead_of_lost_contact_and_data_clears_it()
    {
        var fake = new FakeTimeProvider(TestEvents.Now());
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer, time: fake);
        var (incident, participation) = await TestEvents.SeedScanningAsync(factory);
        Assert.Equal(HttpStatusCode.Accepted, (await PostEventAsync(factory, PriorityEvent(Guid.NewGuid(), participation, "battery-critical", battery: 9))).Status);

        async Task<int> EvaluateAsync()
        {
            await using var scope = factory.Services.CreateAsyncScope();
            return await scope.ServiceProvider.GetRequiredService<CommStatusEvaluator>().RunOnceAsync(CancellationToken.None);
        }

        fake.Advance(TimeSpan.FromSeconds(16));
        Assert.Equal(1, await EvaluateAsync()); // T1: no-comms as before
        fake.Advance(TimeSpan.FromSeconds(600));
        Assert.Equal(1, await EvaluateAsync()); // T2: the battery event makes it probably-battery-depleted
        Assert.Equal(0, await EvaluateAsync());

        var changes = (await OutboxAsync(factory, "sar.telemetry.comm-status-changed.v1")).Select(e => $"{e.Data.GetProperty("previousCommStatus").GetString()}>{e.Data.GetProperty("commStatus").GetString()}").ToList();
        Assert.Equal(["ok>no-comms", "no-comms>probably-battery-depleted"], changes);

        // New data clears it (FR-511 AC 4); a report with a recovered battery ends the Battery critical state, so later silence is lost-contact.
        var now = fake.GetUtcNow();
        var batch = JsonSerializer.Serialize(new
        {
            batchId = Guid.NewGuid(),
            participationId = participation,
            sourceId = "sim-0001",
            sourceType = "simulator",
            precisionClass = "simulated",
            sentAt = Iso(now),
            reports = new[] { new { seq = 0, deviceTime = Iso(now.AddSeconds(-1)), lat = 31.01, lon = 34.95, horizontalAccuracyM = 5.0, batteryPct = 80.0 } },
        });
        Assert.Equal(HttpStatusCode.OK, (await SendAsync(factory, HttpMethod.Post, "/v1/telemetry/batches", batch)).Status);
        fake.Advance(TimeSpan.FromSeconds(601));
        Assert.Equal(1, await EvaluateAsync());
        var after = (await OutboxAsync(factory, "sar.telemetry.comm-status-changed.v1")).Select(e => e.Data.GetProperty("commStatus").GetString()).ToList();
        Assert.Equal(["no-comms", "probably-battery-depleted", "ok", "lost-contact"], after);
        _ = incident;
    }

    // OQ-211: reports buffered before the event are uploaded after it; they must not end the Battery critical state.
    [Fact]
    public async Task A_report_from_before_the_battery_critical_event_does_not_end_the_state()
    {
        var fake = new FakeTimeProvider(TestEvents.Now());
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer, time: fake);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var raised = fake.GetUtcNow();
        Assert.Equal(HttpStatusCode.Accepted, (await PostEventAsync(factory, PriorityEvent(Guid.NewGuid(), participation, "battery-critical", deviceTime: raised, battery: 9))).Status);

        var batch = JsonSerializer.Serialize(new
        {
            batchId = Guid.NewGuid(),
            participationId = participation,
            sourceId = "sim-0001",
            sourceType = "simulator",
            precisionClass = "simulated",
            sentAt = Iso(raised),
            reports = new[] { new { seq = 0, deviceTime = Iso(raised.AddMinutes(-2)), lat = 31.01, lon = 34.95, horizontalAccuracyM = 5.0, batteryPct = 80.0 } },
        });
        Assert.Equal(HttpStatusCode.OK, (await SendAsync(factory, HttpMethod.Post, "/v1/telemetry/batches", batch)).Status);

        await using var scope = factory.Services.CreateAsyncScope();
        var evaluator = scope.ServiceProvider.GetRequiredService<CommStatusEvaluator>();
        fake.Advance(TimeSpan.FromSeconds(601));
        Assert.Equal(1, await evaluator.RunOnceAsync(CancellationToken.None));
        var changes = (await OutboxAsync(factory, "sar.telemetry.comm-status-changed.v1")).Select(e => e.Data.GetProperty("commStatus").GetString()).ToList();
        Assert.Equal("probably-battery-depleted", changes[^1]);
    }

    // A device clock far ahead at the crossing, then corrected: the recovery must still end the state.
    [Fact]
    public async Task A_battery_critical_event_from_a_clock_far_ahead_does_not_keep_the_state_armed()
    {
        var fake = new FakeTimeProvider(TestEvents.Now());
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer, time: fake);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var ahead = fake.GetUtcNow().AddHours(1);
        Assert.Equal(HttpStatusCode.Accepted, (await PostEventAsync(factory, PriorityEvent(Guid.NewGuid(), participation, "battery-critical", deviceTime: ahead, battery: 9))).Status);

        fake.Advance(TimeSpan.FromMinutes(5));
        var now = fake.GetUtcNow();
        var batch = JsonSerializer.Serialize(new
        {
            batchId = Guid.NewGuid(),
            participationId = participation,
            sourceId = "sim-0001",
            sourceType = "simulator",
            precisionClass = "simulated",
            sentAt = Iso(now),
            reports = new[] { new { seq = 0, deviceTime = Iso(now), lat = 31.01, lon = 34.95, horizontalAccuracyM = 5.0, batteryPct = 80.0 } },
        });
        Assert.Equal(HttpStatusCode.OK, (await SendAsync(factory, HttpMethod.Post, "/v1/telemetry/batches", batch)).Status);

        await using var scope = factory.Services.CreateAsyncScope();
        fake.Advance(TimeSpan.FromSeconds(601));
        Assert.Equal(1, await scope.ServiceProvider.GetRequiredService<CommStatusEvaluator>().RunOnceAsync(CancellationToken.None));
        var changes = (await OutboxAsync(factory, "sar.telemetry.comm-status-changed.v1")).Select(e => e.Data.GetProperty("commStatus").GetString()).ToList();
        Assert.Equal("lost-contact", changes[^1]);
    }

    // AC 3 and 4 (ADR-0005 rule 5, ICD-004 section 2.13): the pull serves the contiguous prefix after the last acknowledged sequence; batch responses carry it too.
    [Fact]
    public async Task Pull_serves_only_the_contiguous_prefix_after_the_last_acknowledged_sequence_and_a_replicated_message_is_stored_once()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer);
        var (incident, participation) = await TestEvents.SeedScanningAsync(factory);
        var m2 = Enqueued(incident, participation, 2);
        await ReplicateAsync(factory, Enqueued(incident, participation, 1), m2, m2, Enqueued(incident, participation, 4)); // 3 has not replicated; 2 is delivered twice

        var url = $"/v1/telemetry/downlink?participationId={participation:D}";
        var (status, pull) = await SendAsync(factory, HttpMethod.Get, url);
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.True(ContractSchemas.Validate("downlink", "Downlink", pull.GetRawText()).IsValid);
        Assert.Equal("1,2", Seqs(pull)); // the gap before 4 stops the prefix
        Assert.Equal("scanning", pull.GetProperty("collection").GetProperty("mode").GetString());

        await ReplicateAsync(factory, Enqueued(incident, participation, 3));
        Assert.Equal("1,2,3,4", Seqs((await SendAsync(factory, HttpMethod.Get, url)).Body));
        Assert.Equal("3,4", Seqs((await SendAsync(factory, HttpMethod.Get, url + "&afterSeq=2")).Body)); // explicit afterSeq
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync(factory, HttpMethod.Post, "/v1/telemetry/downlink/ack", AckBody(participation, 2))).Status);
        Assert.Equal("3,4", Seqs((await SendAsync(factory, HttpMethod.Get, url)).Body)); // afterSeq absent: the last acknowledged throughSeq (reinstall case)
        Assert.Equal("1,2,3,4", Seqs((await SendAsync(factory, HttpMethod.Get, url + "&afterSeq=0")).Body));

        // A batch response carries the same pending messages (ADR-0005 rule 5), also for a repeated batch id.
        var now = TestEvents.Now();
        var batch = JsonSerializer.Serialize(new
        {
            batchId = Guid.NewGuid(),
            participationId = participation,
            sourceId = "sim-0001",
            sourceType = "simulator",
            precisionClass = "simulated",
            sentAt = Iso(now),
            reports = new[] { new { seq = 0, deviceTime = Iso(now.AddSeconds(-1)), lat = 31.01, lon = 34.95, horizontalAccuracyM = 5.0 } },
        });
        var uploaded = await SendAsync(factory, HttpMethod.Post, "/v1/telemetry/batches", batch);
        Assert.Equal(HttpStatusCode.OK, uploaded.Status);
        Assert.True(ContractSchemas.Validate("location", "BatchResult", uploaded.Body.GetRawText()).IsValid);
        Assert.Equal("3,4", Seqs(uploaded.Body.GetProperty("downlink")));
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync(factory, HttpMethod.Post, "/v1/telemetry/downlink/ack", AckBody(participation, 4))).Status);
        var replay = await SendAsync(factory, HttpMethod.Post, "/v1/telemetry/batches", batch);
        Assert.Equal(1, replay.Body.GetProperty("acceptedCount").GetInt32()); // the original result
        Assert.Equal(string.Empty, Seqs(replay.Body.GetProperty("downlink"))); // nothing pending any more

        await using var scope = factory.Services.CreateAsyncScope();
        // The live consumer also replays the shared stream of other tests: only this participation is counted.
        Assert.Equal(4, await scope.ServiceProvider.GetRequiredService<TelemetryDbContext>().DownlinkMessages.CountAsync(m => m.ParticipationId == participation));
    }

    // OQ-155 (ICD-001 section 4.1, NFR-402): every downlink carries the complete collection config: the configured defaults while the incident
    // is unknown (configVersion 0), then the incident settings with the incident version; a repeated pull brings it again.
    [Fact]
    public async Task Pull_carries_the_config_from_the_configured_defaults_then_from_the_incident_settings()
    {
        var extra = new Dictionary<string, string?>(NoBackgroundTimer)
        {
            ["Sar:Telemetry:Defaults:SamplingIntervalSec"] = "4",
            ["Sar:Telemetry:Defaults:UploadIntervalSec"] = "10",
        };
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: extra);
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        await TestEvents.ProjectAsync(factory, TestEvents.Participation(incident, participation, "scanning", [new CollectionWindow { From = TestEvents.Now().AddMinutes(-10) }], simulated: false, userId: TestEvents.OwnerId));
        var url = $"/v1/telemetry/downlink?participationId={participation:D}";
        var owner = TestEvents.OwnerId.ToString("D");

        var (status, before) = await SendAsync(factory, HttpMethod.Get, url, principal: owner);
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.True(ContractSchemas.Validate("downlink", "Downlink", before.GetRawText()).IsValid);
        Assert.Equal(0, before.GetProperty("configVersion").GetInt64());
        Assert.Equal(
            """{"samplingIntervalSec":4,"uploadIntervalSec":10,"lowAccuracyThresholdM":20,"lowBatteryPct":20,"criticalBatteryPct":10}""",
            before.GetProperty("config").GetRawText());

        var settings = new IncidentTelemetrySettings { SamplingIntervalSec = 3, UploadIntervalSec = 7, NoCommsAfterSec = 21, LostContactAfterSec = 900, LowAccuracyThresholdM = 25, LowBatteryPct = 30, CriticalBatteryPct = 12 };
        await TestEvents.ProjectAsync(factory, TestEvents.Incident(incident, mode: "real", settings: settings));
        for (var pull = 0; pull < 2; pull++)
        {
            var (_, after) = await SendAsync(factory, HttpMethod.Get, url, principal: owner);
            Assert.True(ContractSchemas.Validate("downlink", "Downlink", after.GetRawText()).IsValid);
            Assert.Equal(1, after.GetProperty("configVersion").GetInt64());
            Assert.Equal(
                """{"samplingIntervalSec":3,"uploadIntervalSec":7,"lowAccuracyThresholdM":25,"lowBatteryPct":30,"criticalBatteryPct":12}""",
                after.GetProperty("config").GetRawText());
        }
    }

    [Fact]
    public async Task Pull_and_ack_are_limited_to_the_owner_and_validate_their_input()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer);
        var (incident, participation) = await TestEvents.SeedScanningAsync(factory, simulated: false, mode: "real", userId: TestEvents.OwnerId);
        await ReplicateAsync(factory, Enqueued(incident, participation, 1));
        var owner = TestEvents.OwnerId.ToString("D");
        var url = $"/v1/telemetry/downlink?participationId={participation:D}";

        Assert.Equal(HttpStatusCode.Forbidden, (await SendAsync(factory, HttpMethod.Get, url, principal: TestEvents.StrangerId.ToString("D"))).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(factory, HttpMethod.Get, $"/v1/telemetry/downlink?participationId={Guid.NewGuid():D}", principal: owner)).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await SendAsync(factory, HttpMethod.Get, url + "&afterSeq=-1", principal: owner)).Status);
        Assert.Equal("1", Seqs((await SendAsync(factory, HttpMethod.Get, url, principal: owner)).Body));

        Assert.Equal(HttpStatusCode.Forbidden, (await SendAsync(factory, HttpMethod.Post, "/v1/telemetry/downlink/ack", AckBody(participation, 1), TestEvents.StrangerId.ToString("D"))).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await SendAsync(factory, HttpMethod.Post, "/v1/telemetry/downlink/ack", "{\"participationId\":\"x\"}", owner)).Status);
        var beyond = await SendAsync(factory, HttpMethod.Post, "/v1/telemetry/downlink/ack", AckBody(participation, 5), owner); // never served
        Assert.Equal(HttpStatusCode.BadRequest, beyond.Status);
        Assert.Equal("downlink.ack-invalid", beyond.Body.GetProperty("reasonCode").GetString());
        Assert.Empty(await OutboxAsync(factory, "sar.telemetry.downlink-acknowledged.v1"));
    }

    // S13-04 (FR-319 AC 1, FR-1009): the owner of an ended participation still pulls its queue, so the purge message reaches the device.
    [Fact]
    public async Task The_owner_of_a_removed_participation_pulls_only_the_purge_messages()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer);
        var (incident, participation) = await TestEvents.SeedScanningAsync(factory, simulated: false, mode: "real", userId: TestEvents.OwnerId);
        await TestEvents.ProjectAsync(factory, TestEvents.Participation(incident, participation, "removed", [], simulated: false, userId: TestEvents.OwnerId, endedAt: TestEvents.Now(), version: 2));
        await ReplicateAsync(factory, Enqueued(incident, participation, 1), Removed(incident, participation, 2)); // FR-319 AC 1: not the earlier message

        var pulled = await SendAsync(factory, HttpMethod.Get, $"/v1/telemetry/downlink?participationId={participation:D}", principal: TestEvents.OwnerId.ToString("D"));

        Assert.Equal(HttpStatusCode.OK, pulled.Status);
        Assert.Equal("2", Seqs(pulled.Body));
        Assert.Equal("stop", pulled.Body.GetProperty("collection").GetProperty("mode").GetString());
    }

    // AC 5 (FR-509 AC 3, FR-811 AC 2): the ack publishes throughSeq and the user acknowledgements; a repeat publishes nothing new, and the sequence never moves back.
    [Fact]
    public async Task Ack_publishes_through_seq_and_user_acknowledgements_and_never_moves_back()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer);
        var (incident, participation) = await TestEvents.SeedScanningAsync(factory);
        var critical = Guid.NewGuid();
        await ReplicateAsync(factory, Enqueued(incident, participation, 1), Enqueued(incident, participation, 2, critical, requiresAck: true));

        const string ackUrl = "/v1/telemetry/downlink/ack";
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync(factory, HttpMethod.Post, ackUrl, AckBody(participation, 2, critical, Guid.NewGuid()))).Status); // the unknown id is dropped
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync(factory, HttpMethod.Post, ackUrl, AckBody(participation, 2, critical))).Status); // user ack repeated: still news? no
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync(factory, HttpMethod.Post, ackUrl, AckBody(participation, 1))).Status); // late and lower: no event, no regression

        var events = await OutboxAsync(factory, "sar.telemetry.downlink-acknowledged.v1");
        Assert.True(events.Count >= 1);
        var first = events[0];
        Assert.Equal(incident, first.IncidentId);
        Assert.Equal(2, first.Data.GetProperty("throughSeq").GetInt64());
        Assert.Equal([critical], first.Data.GetProperty("userAcknowledgedMessageIds").EnumerateArray().Select(i => i.GetGuid()));
        Assert.True(ContractSchemas.Validate("events", "DownlinkAcknowledgedData", first.Data.GetRawText()).IsValid);
        Assert.All(events, e => Assert.Equal(2, e.Data.GetProperty("throughSeq").GetInt64()));

        await using var scope = factory.Services.CreateAsyncScope();
        Assert.Equal(2, await scope.ServiceProvider.GetRequiredService<TelemetryDbContext>().DownlinkAcks.Where(a => a.ParticipationId == participation).Select(a => a.ThroughSeq).SingleAsync());
    }

    [Fact]
    public async Task A_downlink_event_that_cannot_be_read_is_skipped()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra, extra: NoBackgroundTimer);
        var (incident, participation) = await TestEvents.SeedScanningAsync(factory);
        var broken = new EventEnvelope
        {
            Id = Guid.NewGuid(),
            Type = "sar.operations.downlink-enqueued.v1",
            Source = "operations",
            Time = TestEvents.Now(),
            IncidentId = incident,
            Data = JsonSerializer.SerializeToElement(new { participationId = participation, message = new { recipientSeq = 1, messageId = Guid.NewGuid(), type = "from-the-future" } }),
        };
        await ReplicateAsync(factory, broken);
        await using var scope = factory.Services.CreateAsyncScope();
        Assert.Equal(0, await scope.ServiceProvider.GetRequiredService<TelemetryDbContext>().DownlinkMessages.CountAsync(m => m.ParticipationId == participation));
    }
}
