using System.Diagnostics;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Sar.Contracts;
using Sar.RealtimeGateway.Core;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.RealtimeGateway.Api.Tests;

/// <summary>S7-08 (#319): alert and broadcast messages, the recipient capability of subject-found alerts, the summary hint, and the field hub (ICD-002 v0.8, ICD-001 section 4.4).</summary>
#pragma warning disable CA1001 // the factory and the issuer are disposed by IAsyncLifetime
public sealed class SprintSevenMessagesTests : IAsyncLifetime
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 3, 10, 0, 0, TimeSpan.Zero);
    private readonly TestTokenIssuer _tokens = new();
    private readonly GatewayFactory _factory;

    public SprintSevenMessagesTests() => _factory = new GatewayFactory { Tokens = _tokens };

    public Task InitializeAsync()
    {
        _ = _factory.Server;
        return Task.CompletedTask;
    }

    public async Task DisposeAsync()
    {
        await _factory.DisposeAsync();
        _tokens.Dispose();
    }

    private static EventEnvelope Event(string type, Guid incident, long? seq, object data) => new()
    {
        Id = Guid.NewGuid(),
        Type = type,
        Source = "operations",
        Time = T0,
        IncidentId = incident,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(data, ContractJson.Options),
    };

    private static Alert AlertOf(Guid incident, string type, string level, long version = 1) => new()
    {
        AlertId = Guid.NewGuid(),
        IncidentId = incident,
        Type = type,
        Level = level,
        State = "open",
        RaisedAt = T0,
        Data = JsonSerializer.SerializeToElement(new { }),
        Version = version,
    };

    private async Task<(HubConnection Connection, Channel<JsonElement> Messages, Guid User)> ConnectAsync(string role, Guid? incident)
    {
        var user = Guid.NewGuid();
        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-roles-changed.v1", user, 1, roles: [role]);
        var connection = _factory.ConnectWithToken(_tokens.User(user));
        var messages = Channel.CreateUnbounded<JsonElement>();
        connection.On<JsonElement>("onMessage", message => messages.Writer.TryWrite(message));
        await connection.StartAsync();
        if (incident is { } id)
        {
            await _factory.KnowAsync(id);
            await connection.InvokeAsync<JsonElement>("subscribeIncident", id);
        }

        return (connection, messages, user);
    }

    private static async Task<JsonElement> NextAsync(Channel<JsonElement> messages)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        return await messages.Reader.ReadAsync(timeout.Token);
    }

    private static async Task AssertNothingAsync(Channel<JsonElement> messages)
    {
        await Task.Delay(300);
        Assert.False(messages.Reader.TryRead(out var unexpected), $"unexpected message {unexpected}");
    }

    private static void AssertValid(JsonElement message)
    {
        var validation = ContractSchemas.Validate("c2", "AnyLiveMessage", message.GetRawText());
        Assert.True(validation.IsValid, string.Join('\n', validation.Errors));
    }

    [Fact]
    public async Task Alert_and_broadcast_messages_are_forwarded_with_their_sequence_and_validate()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var (connection, messages, _) = await ConnectAsync("c2-no-log", incident);
        await using var keep = connection;

        var alert = AlertOf(incident, "sos", "info"); // info: no hint
        var broadcast = new Broadcast
        {
            BroadcastId = Guid.NewGuid(),
            IncidentId = incident,
            Scope = new BroadcastScope { Kind = "all" },
            Text = "Return to base",
            CreatedAt = T0,
            CreatedBy = "dev:ic",
            Recipients = [],
            Version = 1,
        };
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.AlertUpserted, incident, 1, alert));
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.BroadcastUpserted, incident, 2, broadcast));

        var a = await NextAsync(messages);
        var b = await NextAsync(messages);
        Assert.Equal(("alert.upserted.v1", "operations", 1L), (a.GetProperty("type").GetString(), a.GetProperty("stream").GetString(), a.GetProperty("seq").GetInt64()));
        Assert.Equal(alert.AlertId, a.GetProperty("data").GetProperty("alertId").GetGuid());
        Assert.Equal(("broadcast.upserted.v1", 2L), (b.GetProperty("type").GetString(), b.GetProperty("seq").GetInt64()));
        AssertValid(a);
        AssertValid(b);
        await AssertNothingAsync(messages); // an info alert raises no summary hint
    }

    // AC 1 (FR-809 AC 1, ICD-002 section 2.2 rule 6): no capability, no subject-found message, and no false gap.
    [Fact]
    public async Task A_subject_found_alert_reaches_only_holders_of_the_capability_and_the_others_see_no_gap()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var (with, withMessages, _) = await ConnectAsync("c2-operator", incident);
        var (without, withoutMessages, _) = await ConnectAsync("c2-no-log", incident);
        await using var keepWith = with;
        await using var keepWithout = without;

        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.AlertUpserted, incident, 1, AlertOf(incident, "subject-found", "critical")));
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.AlertUpserted, incident, 2, AlertOf(incident, "sos", "info")));
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.AlertUpserted, incident, 3, AlertOf(incident, "no-comms", "info"))); // everybody gets it

        // The holder gets the alert, then the summary hint (a Critical alert), then the two others.
        var holder = new[] { await NextAsync(withMessages), await NextAsync(withMessages), await NextAsync(withMessages), await NextAsync(withMessages) };
        Assert.Equal(["alert.upserted.v1", "alerts.summary-changed.v1", "alert.upserted.v1", "alert.upserted.v1"], holder.Select(m => m.GetProperty("type").GetString()));
        Assert.Equal(1L, holder[0].GetProperty("seq").GetInt64());
        Assert.Equal("subject-found", holder[0].GetProperty("data").GetProperty("type").GetString());

        // The connection without the capability never sees the subject-found alert itself (the content-free hint goes to everybody); the next
        // message it gets covers the skipped sequence (fromSeq).
        Assert.Equal("alerts.summary-changed.v1", (await NextAsync(withoutMessages)).GetProperty("type").GetString());
        var first = await NextAsync(withoutMessages);
        Assert.Equal("sos", first.GetProperty("data").GetProperty("type").GetString());
        Assert.Equal((2L, 1L), (first.GetProperty("seq").GetInt64(), first.GetProperty("fromSeq").GetInt64()));
        var second = await NextAsync(withoutMessages);
        Assert.Equal(3L, second.GetProperty("seq").GetInt64());
        Assert.False(second.TryGetProperty("fromSeq", out _));
        AssertValid(first);
    }

    [Fact]
    public async Task A_user_who_loses_the_capability_stops_receiving_subject_found_alerts_and_keeps_the_connection()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var (connection, messages, user) = await ConnectAsync("c2-operator", incident);
        await using var keep = connection;
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.AlertUpserted, incident, 1, AlertOf(incident, "subject-found", "info")));
        Assert.Equal("subject-found", (await NextAsync(messages)).GetProperty("data").GetProperty("type").GetString());

        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-roles-changed.v1", user, 2, roles: ["c2-no-log"]);
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.AlertUpserted, incident, 2, AlertOf(incident, "subject-found", "info")));
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.AlertUpserted, incident, 3, AlertOf(incident, "sos", "info")));

        var next = await NextAsync(messages);
        Assert.Equal(("sos", 3L, 1L), (next.GetProperty("data").GetProperty("type").GetString(), next.GetProperty("seq").GetInt64(), next.GetProperty("fromSeq").GetInt64()));
        Assert.Equal(HubConnectionState.Connected, connection.State);
    }

    [Fact]
    public async Task Skipped_restricted_messages_of_both_kinds_are_covered_by_the_next_message()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var (connection, messages, _) = await ConnectAsync("c2-no-log", incident); // holds neither log.view nor alerts.subjectfound.receive
        await using var keep = connection;

        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.AlertUpserted, incident, 1, AlertOf(incident, "subject-found", "critical")));
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.LogEntryAppended, incident, 2, new { entryId = Guid.NewGuid(), incidentId = incident, logSeq = 1, serverTime = T0, actor = "dev:ic", type = "subject-added", refs = Array.Empty<object>(), data = new { displayLabel = "Unknown" } }));
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.AlertUpserted, incident, 3, AlertOf(incident, "sos", "info")));

        Assert.Equal("alerts.summary-changed.v1", (await NextAsync(messages)).GetProperty("type").GetString()); // the hint of the Critical alert
        var message = await NextAsync(messages);
        Assert.Equal((3L, 1L), (message.GetProperty("seq").GetInt64(), message.GetProperty("fromSeq").GetInt64())); // 1 and 2 are both covered
    }

    // AC 2 (ICD-002 section 5.16): the hint reaches every c2.view connection, including those subscribed to other incidents or to none.
    [Fact]
    public async Task The_summary_hint_reaches_connections_of_other_incidents_and_unsubscribed_ones_and_carries_no_content()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var other = Guid.NewGuid();
        var (onIncident, onIncidentMessages, _) = await ConnectAsync("c2-no-log", incident);
        var (onOther, onOtherMessages, _) = await ConnectAsync("c2-no-log", other);
        var (none, noneMessages, _) = await ConnectAsync("c2-no-log", null);
        var (casual, casualMessages, _) = await ConnectAsync("casual", null); // no c2.view
        await using var k1 = onIncident;
        await using var k2 = onOther;
        await using var k3 = none;
        await using var k4 = casual;

        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.AlertUpserted, incident, 1, AlertOf(incident, "sos", "critical")));

        Assert.Equal("alert.upserted.v1", (await NextAsync(onIncidentMessages)).GetProperty("type").GetString());
        foreach (var channel in new[] { onIncidentMessages, onOtherMessages, noneMessages })
        {
            var hint = await NextAsync(channel);
            Assert.Equal(("alerts.summary-changed.v1", "control"), (hint.GetProperty("type").GetString(), hint.GetProperty("stream").GetString()));
            Assert.False(hint.TryGetProperty("seq", out _)); // no sequence
            Assert.Equal(incident, hint.GetProperty("data").GetProperty("incidentId").GetGuid());
            Assert.Equal(["incidentId"], hint.GetProperty("data").EnumerateObject().Select(p => p.Name));
            AssertValid(hint);
        }

        await AssertNothingAsync(onOtherMessages); // the alert itself stays in its incident
        await AssertNothingAsync(casualMessages);
    }

    private static readonly double[][] Ring = [[34.9, 31.0], [34.91, 31.0], [34.91, 31.01], [34.9, 31.0]];

    private static object ClosedIncident(Guid incident) => new
    {
        incident = new
        {
            incidentId = incident,
            name = "x",
            mode = "exercise",
            state = "closed",
            primaryReferencePoint = new { lat = 31.0, lon = 34.9 },
            searchArea = new { type = "Polygon", coordinates = new[] { Ring } },
            searchAreaShape = new { type = "circle", radiusM = 100 },
            version = 3,
        },
        openedAt = T0,
        closedAt = T0,
        settings = new { samplingIntervalSec = 2, uploadIntervalSec = 5, noCommsAfterSec = 15, lostContactAfterSec = 600, lowAccuracyThresholdM = 20, lowBatteryPct = 20, criticalBatteryPct = 10 },
    };

    [Fact]
    public async Task The_summary_hint_is_also_sent_when_an_incident_is_closed_and_not_for_a_warning()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var (connection, messages, _) = await ConnectAsync("c2-no-log", incident);
        await using var keep = connection;

        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.AlertUpserted, incident, 1, AlertOf(incident, "no-comms", "warning")));
        Assert.Equal("alert.upserted.v1", (await NextAsync(messages)).GetProperty("type").GetString());
        await AssertNothingAsync(messages);

        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.IncidentUpdated, incident, 2, ClosedIncident(incident)));
        Assert.Equal("incident.updated.v1", (await NextAsync(messages)).GetProperty("type").GetString());
        Assert.Equal("alerts.summary-changed.v1", (await NextAsync(messages)).GetProperty("type").GetString());
    }

    // AC 5 (NFR-104): an acknowledgement reaches two C2 connections within 2 s (95th percentile; the maximum of 30 samples here).
    [Fact]
    public async Task An_alert_acknowledgement_reaches_two_c2_connections_within_two_seconds()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var (one, oneMessages, _) = await ConnectAsync("c2-no-log", incident);
        var (two, twoMessages, _) = await ConnectAsync("c2-operator", incident);
        await using var k1 = one;
        await using var k2 = two;

        var latencies = new List<TimeSpan>();
        var alert = AlertOf(incident, "sos", "info");
        for (var i = 1; i <= 30; i++)
        {
            var acknowledged = alert with { Version = i + 1, Acknowledgement = new AlertAcknowledgement { By = "dev:ic", At = T0.AddSeconds(i) } };
            var clock = Stopwatch.StartNew();
            await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.AlertUpserted, incident, i, acknowledged));
            await NextAsync(oneMessages);
            await NextAsync(twoMessages);
            latencies.Add(clock.Elapsed);
        }

        Assert.True(latencies.Max() < TimeSpan.FromSeconds(2), $"slowest acknowledgement took {latencies.Max()}");
    }

    private async Task<(HubConnection Connection, Channel<(Guid Participation, JsonElement Message)> Pushed)> ConnectFieldAsync(string role, Guid? asUser = null)
    {
        var user = asUser ?? Guid.NewGuid();
        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-roles-changed.v1", user, 1, roles: [role]);
        var connection = _factory.ConnectFieldWithToken(_tokens.User(user));
        var pushed = Channel.CreateUnbounded<(Guid, JsonElement)>();
        connection.On<Guid, JsonElement>("onDownlink", (participation, message) => pushed.Writer.TryWrite((participation, message)));
        await connection.StartAsync();
        return (connection, pushed);
    }

    private static async Task<string?> SubscribeErrorAsync(HubConnection connection, Guid participation)
    {
        try
        {
            await connection.InvokeAsync<JsonElement>("subscribeParticipation", participation);
            return null;
        }
        catch (HubException error)
        {
            return error.Message.Split(':').Last().Trim();
        }
    }

    // Review of S7-08: a user blocked after subscribing loses the field connection too (ICD-001 section 4.4, same authentication as /hubs/c2).
    [Fact]
    public async Task Blocking_a_user_closes_their_field_hub_connection_with_session_revoked()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        var owner = Guid.NewGuid();
        await _factory.Bus.DeliverIncidentAsync(incident, "real");
        await _factory.Bus.DeliverParticipationAsync(incident, participation, isSimulated: false, userId: owner);
        var (connection, _) = await ConnectFieldAsync("trained", owner);
        await using var kept = connection;
        var closed = new TaskCompletionSource<Exception?>(TaskCreationOptions.RunContinuationsAsynchronously);
        connection.Closed += e => { closed.TrySetResult(e); return Task.CompletedTask; };
        Assert.Null(await SubscribeErrorAsync(connection, participation));

        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-blocked.v1", owner, 2, status: "blocked", roles: ["trained"]);

        var error = await closed.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Contains("session.revoked", error?.Message, StringComparison.Ordinal);
    }

    // AC 3 (ICD-001 section 4.4): the simulator client only for simulated participations of Exercise incidents; the owner for their own; anybody else gets auth.capability-missing.
    [Fact]
    public async Task Field_hub_subscription_is_authorized_by_ownership_or_the_simulator_scope()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var exercise = Guid.NewGuid();
        var real = Guid.NewGuid();
        await _factory.Bus.DeliverIncidentAsync(exercise, "exercise");
        await _factory.Bus.DeliverIncidentAsync(real, "real");
        var owner = Guid.NewGuid();
        var simulatedInExercise = Guid.NewGuid();
        var simulatedInReal = Guid.NewGuid();
        var ownedReal = Guid.NewGuid();
        await _factory.Bus.DeliverParticipationAsync(exercise, simulatedInExercise, isSimulated: true, userId: null);
        await _factory.Bus.DeliverParticipationAsync(real, simulatedInReal, isSimulated: true, userId: null);
        await _factory.Bus.DeliverParticipationAsync(real, ownedReal, isSimulated: false, userId: owner);

        var (simulator, _) = await ConnectFieldAsync("exercise-controller");
        var (searcher, _) = await ConnectFieldAsync("trained", owner);
        var (stranger, _) = await ConnectFieldAsync("trained");
        var (viewer, _) = await ConnectFieldAsync("c2-no-log");
        await using var k1 = simulator;
        await using var k2 = searcher;
        await using var k3 = stranger;
        await using var k4 = viewer;

        Assert.Null(await SubscribeErrorAsync(simulator, simulatedInExercise));
        Assert.Equal("auth.capability-missing", await SubscribeErrorAsync(simulator, simulatedInReal)); // simulated participations of Exercise incidents only
        Assert.Equal("auth.capability-missing", await SubscribeErrorAsync(simulator, ownedReal)); // not simulated, not theirs
        Assert.Null(await SubscribeErrorAsync(searcher, ownedReal));
        Assert.Equal("auth.capability-missing", await SubscribeErrorAsync(searcher, simulatedInExercise));
        Assert.Equal("auth.capability-missing", await SubscribeErrorAsync(stranger, ownedReal));
        Assert.Equal("auth.capability-missing", await SubscribeErrorAsync(viewer, simulatedInExercise));
        Assert.Equal("participation.not-found", await SubscribeErrorAsync(simulator, Guid.NewGuid()));

        var result = await simulator.InvokeAsync<JsonElement>("subscribeParticipation", simulatedInExercise);
        Assert.True(result.TryGetProperty("serverTime", out _));
    }

    [Fact]
    public async Task Field_hub_refuses_a_connection_without_a_valid_token()
    {
        await using var none = _factory.ConnectFieldWithToken("not-a-token");
        await Assert.ThrowsAnyAsync<Exception>(() => none.StartAsync());
    }

    // AC 4 (ICD-001 section 4.4): a pushed message is the same JSON as the message of the event, which is what telemetry serves on a pull; only subscribers get it.
    [Fact]
    public async Task A_downlink_message_is_pushed_to_the_subscribed_participation_as_the_same_contract_json()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        await _factory.Bus.DeliverIncidentAsync(incident, "exercise");
        var participation = Guid.NewGuid();
        var other = Guid.NewGuid();
        await _factory.Bus.DeliverParticipationAsync(incident, participation, isSimulated: true, userId: null);
        await _factory.Bus.DeliverParticipationAsync(incident, other, isSimulated: true, userId: null);
        var (subscribed, pushed) = await ConnectFieldAsync("exercise-controller");
        var (bystander, bystanderPushed) = await ConnectFieldAsync("exercise-controller");
        await using var k1 = subscribed;
        await using var k2 = bystander;
        await subscribed.InvokeAsync<JsonElement>("subscribeParticipation", participation);
        await bystander.InvokeAsync<JsonElement>("subscribeParticipation", other);

        DownlinkMessage message = new DownlinkAlert
        {
            RecipientSeq = 7,
            MessageId = Guid.NewGuid(),
            CreatedAt = T0,
            RequiresAck = true,
            Payload = new AlertPayload { AlertId = Guid.NewGuid(), Type = "sos", Level = "critical", State = "open", IsAcknowledged = false, RaisedAt = T0 },
        };
        await _factory.Bus.DeliverDownlinkAsync(Event(ConsumedEvents.DownlinkEnqueued, incident, null, new DownlinkEnqueuedData { ParticipationId = participation, Message = message }));

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var (target, json) = await pushed.Reader.ReadAsync(timeout.Token);
        Assert.Equal(participation, target);
        var expected = JsonSerializer.SerializeToElement(message, ContractJson.Options); // what telemetry serves in a pull response
        Assert.Equal(expected.GetRawText(), json.GetRawText());
        var validation = ContractSchemas.Validate("downlink", "DownlinkMessage", json.GetRawText());
        Assert.True(validation.IsValid, string.Join('\n', validation.Errors));
        Assert.Equal("alert", json.GetProperty("type").GetString());
        Assert.False(bystanderPushed.Reader.TryRead(out _)); // another participation's group does not get it

        await subscribed.InvokeAsync("unsubscribeParticipation", participation);
        await _factory.Bus.DeliverDownlinkAsync(Event(ConsumedEvents.DownlinkEnqueued, incident, null, new DownlinkEnqueuedData { ParticipationId = participation, Message = message with { } }));
        await Task.Delay(300);
        Assert.False(pushed.Reader.TryRead(out _));
    }

    [Fact]
    public async Task An_unreadable_downlink_event_is_skipped()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        await _factory.Bus.DeliverDownlinkAsync(new EventEnvelope
        {
            Id = Guid.NewGuid(),
            Type = ConsumedEvents.DownlinkEnqueued,
            Source = "operations",
            Time = T0,
            IncidentId = Guid.NewGuid(),
            Data = JsonSerializer.SerializeToElement(new { participationId = "x", message = new { type = "from-the-future" } }),
        });
    }
}
