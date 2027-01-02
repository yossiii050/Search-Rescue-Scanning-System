using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Sar.Contracts;
using Sar.Operations.Alerts;
using Sar.Operations.Alerts.Contracts;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;
using ParticipationModel = Sar.Contracts.Participation;

namespace Sar.Operations.Api.Tests;

/// <summary>S7-04 (#315): alert triggers (FR-805, FR-803, FR-807, FR-808, FR-314, FR-317, FR-408, FR-511; ICD-004 sections 1.18, 2.14; ADR-0025 rules 9, 10).</summary>
[Collection("infrastructure")]
public sealed class AlertTriggerTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;
    private const string Inside = """{"type":"Polygon","coordinates":[[[34.949,31.009],[34.951,31.009],[34.951,31.011],[34.949,31.011],[34.949,31.009]]]}""";

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static Uri Url(string path) => new(path, UriKind.Relative);

    private sealed class Env(OperationsFactory factory, Guid incident) : IAsyncDisposable
    {
        public OperationsFactory Factory { get; } = factory;

        public Guid Incident { get; } = incident;

        public HttpClient Ic { get; } = factory.ClientFor("ic");

        public HttpClient Sim { get; } = factory.ClientFor("controller");

        public async ValueTask DisposeAsync()
        {
            Ic.Dispose();
            Sim.Dispose();
            await Factory.DisposeAsync();
        }
    }

    private async Task<Env> StartAsync()
    {
        var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        using var response = await ic.PostAsync(Url("/v1/incidents"), Body("""{"name":"Triggers","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        return new Env(factory, (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!.IncidentId);
    }

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, text);
        return JsonSerializer.Deserialize<T>(text, Json)!;
    }

    private static async Task<ParticipationModel> JoinAsync(Env env, string trust = "trained", string name = "Searcher", string extra = "") =>
        await ReadAsync<ParticipationModel>(await env.Sim.PostAsync(Url($"/v1/incidents/{env.Incident}/simulated-participations"),
            Body($$"""{"displayName":"{{name}}","requestId":"{{Guid.NewGuid()}}","trustLevel":"{{trust}}"{{extra}}}""")));

    private static async Task<List<Alert>> AlertsAsync(Env env) => [.. (await env.Ic.GetFromJsonAsync<AlertList>(Url($"/v1/incidents/{env.Incident}/alerts?state=all&limit=200"), Json))!.Items];

    private static async Task<Alert[]> OfTypeAsync(Env env, string type) => [.. (await AlertsAsync(env)).Where(a => a.Type == type)];

    private static async Task<OperationsSnapshot> SnapshotAsync(Env env) =>
        (await env.Ic.GetFromJsonAsync<OperationsSnapshot>(Url($"/v1/c2/incidents/{env.Incident}/operations-snapshot"), Json))!;

    private static async Task<ParticipantSummary> PersonAsync(Env env, Guid id) => (await SnapshotAsync(env)).Participants.Single(p => p.ParticipationId == id);

    private static async Task CloseAsync(Env env) => await ReadAsync<JsonElement>(await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/close"),
        Body("""{"outcome":"exercise","override":{"reason":"Test"},"expectedVersion":1}""")));

    private static async Task<LogPage> LogAsync(Env env) => (await env.Ic.GetFromJsonAsync<LogPage>(Url($"/v1/incidents/{env.Incident}/log?limit=200"), Json))!;

    private static async Task<JsonElement[]> CheckOutConfirmationsAsync(Env env, Guid participationId)
    {
        await using var connection = new NpgsqlConnection(env.Factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT message FROM alerts.downlink_messages WHERE participation_id = @participationId AND type = 'check-out-confirmed' ORDER BY recipient_seq", connection);
        command.Parameters.AddWithValue("participationId", participationId);
        await using var reader = await command.ExecuteReaderAsync();
        var messages = new List<JsonElement>();
        while (await reader.ReadAsync())
        {
            messages.Add(JsonDocument.Parse(reader.GetString(0)).RootElement.Clone());
        }

        return [.. messages];
    }

    private static EventEnvelope Envelope<T>(Env env, string type, T data) => new()
    {
        Id = Guid.NewGuid(),
        Type = type,
        Source = "telemetry",
        Time = DateTimeOffset.UtcNow,
        IncidentId = env.Incident,
        Data = JsonSerializer.SerializeToElement(data, Json),
    };

    private static async Task PriorityAsync(Env env, Guid participation, string type, object? payload = null, Guid? eventId = null, double? battery = null, EventEnvelope? replay = null, bool position = true)
    {
        var data = new PriorityEventReceivedData
        {
            EventId = eventId ?? Guid.NewGuid(),
            ParticipationId = participation,
            SourceId = "sim-1",
            SourceType = "simulator",
            DeviceTime = DateTimeOffset.UtcNow,
            Position = position ? new PriorityPosition { Lat = 31.01, Lon = 34.95, HorizontalAccuracyM = 5 } : null,
            BatteryPct = battery,
            Type = type,
            Payload = payload is null ? null : JsonSerializer.SerializeToElement(payload, Json),
            ReceivedAt = DateTimeOffset.UtcNow,
        };
        await using var scope = env.Factory.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<TelemetryAlertsProcessor>().PriorityEventAsync(replay ?? Envelope(env, TelemetryAlertsConsumer.PriorityEvent, data), default);
    }

    // FR-806 AC 3: text added after sending joins the sender's own alert, without a second alert and without cutting the first text.
    [Fact]
    public async Task Text_added_later_joins_the_senders_alert_only()
    {
        await using var env = await StartAsync();
        var sender = await JoinAsync(env, name: "Sender");
        var other = await JoinAsync(env, name: "Other");
        var sos = Guid.NewGuid();
        var first = new string('a', 1000);
        await PriorityAsync(env, sender.ParticipationId, "sos", new { text = first }, sos);

        await PriorityAsync(env, sender.ParticipationId, "priority-event-details", new { detailsForEventId = sos, text = new string('b', 2000) });
        await PriorityAsync(env, other.ParticipationId, "priority-event-details", new { detailsForEventId = sos, text = "not mine" });

        var alert = Assert.Single(await OfTypeAsync(env, "sos"));
        Assert.Single(await AlertsAsync(env), a => a.Level != "info"); // no second alert (the rest are "participant joined")
        Assert.Equal(first, alert.Text);
        Assert.Equal(2000, Assert.Single(alert.AddedTexts!).Text.Length);
        Assert.Equal("open", alert.State);
        var entry = Assert.Single((await LogAsync(env)).Items, e => e.Type == "alert-text-added");
        Assert.Equal(new string('b', 2000), entry.Text);
    }

    [Fact]
    public async Task Text_that_arrives_before_its_event_waits_for_it()
    {
        await using var env = await StartAsync();
        var sender = await JoinAsync(env);
        var finding = Guid.NewGuid();

        await PriorityAsync(env, sender.ParticipationId, "priority-event-details", new { detailsForEventId = finding, text = "by the wall" });
        Assert.DoesNotContain(await AlertsAsync(env), a => a.Level != "info");

        await PriorityAsync(env, sender.ParticipationId, "critical-finding", eventId: finding);
        var alert = Assert.Single(await OfTypeAsync(env, "critical-finding"));
        Assert.Equal("by the wall", Assert.Single(alert.AddedTexts!).Text);
        Assert.Equal("by the wall", Assert.Single((await LogAsync(env)).Items, e => e.Type == "alert-text-added").Text);
    }

    // FR-806 AC 3: the phone is told the text was sent, so it reaches the alert also after the sender's participation ended.
    [Fact]
    public async Task Text_added_after_the_participation_ended_still_joins_the_alert()
    {
        await using var env = await StartAsync();
        var sender = await JoinAsync(env);
        var sos = Guid.NewGuid();
        await PriorityAsync(env, sender.ParticipationId, "sos", eventId: sos);
        await PriorityAsync(env, sender.ParticipationId, "check-out", new { });

        await PriorityAsync(env, sender.ParticipationId, "priority-event-details", new { detailsForEventId = sos, text = "written before leaving" });

        var alert = Assert.Single(await OfTypeAsync(env, "sos"));
        Assert.Equal("written before leaving", Assert.Single(alert.AddedTexts!).Text);
    }

    // FR-809: text added to Subject found stays Sensitive: never on the alert or in the log, only in the recorded report text.
    [Fact]
    public async Task Text_added_to_subject_found_is_only_in_the_report_text()
    {
        await using var env = await StartAsync();
        var sender = await JoinAsync(env);
        var found = Guid.NewGuid();
        await PriorityAsync(env, sender.ParticipationId, "subject-found", eventId: found);
        Assert.Null(Assert.Single(await OfTypeAsync(env, "subject-found")).HasReportText);

        await PriorityAsync(env, sender.ParticipationId, "priority-event-details", new { detailsForEventId = found, text = "breathing" });
        await PriorityAsync(env, sender.ParticipationId, "priority-event-details", new { detailsForEventId = found, text = "left leg hurt" });

        var alert = Assert.Single(await OfTypeAsync(env, "subject-found"));
        Assert.True(alert.HasReportText);
        Assert.Null(alert.Text);
        Assert.Null(alert.AddedTexts);
        var report = await env.Ic.GetFromJsonAsync<AlertReportText>(Url($"/v1/alerts/{alert.AlertId}/report-text"), Json);
        Assert.Equal("breathing", report!.Text);
        Assert.Equal("left leg hurt", Assert.Single(report.AddedTexts!).Text);
        Assert.DoesNotContain("breathing", JsonSerializer.Serialize(await LogAsync(env), Json), StringComparison.Ordinal);
        Assert.DoesNotContain("left leg hurt", JsonSerializer.Serialize(await LogAsync(env), Json), StringComparison.Ordinal);
    }

    private static async Task CommAsync(Env env, Guid participation, string status)
    {
        var data = new CommStatusChangedData { ParticipationId = participation, CommStatus = status, PreviousCommStatus = "ok", LastDataReceivedAt = DateTimeOffset.UtcNow.AddMinutes(-3) };
        await using var scope = env.Factory.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<TelemetryAlertsProcessor>().CommStatusAsync(Envelope(env, TelemetryAlertsConsumer.CommStatus, data), default);
    }

    [Fact]
    public async Task Priority_events_raise_their_alert_at_the_catalog_level_and_a_repeat_creates_no_second_alert()
    {
        await using var env = await StartAsync();
        var p = await JoinAsync(env);
        var sosEvent = Guid.NewGuid();
        await PriorityAsync(env, p.ParticipationId, "sos", new { text = "help" }, sosEvent, battery: 40);
        await PriorityAsync(env, p.ParticipationId, "sos", new { text = "help" }, sosEvent); // a repeated eventId (a second delivery with its own envelope id)
        await PriorityAsync(env, p.ParticipationId, "critical-finding", new { text = "boot" });
        await PriorityAsync(env, p.ParticipationId, "subject-found", new { text = "near the stream" });
        await PriorityAsync(env, p.ParticipationId, "battery-critical", battery: 9);

        var alerts = await AlertsAsync(env);
        var sos = Assert.Single(alerts, a => a.Type == "sos");
        Assert.Equal(("critical", "open", sosEvent, "help"), (sos.Level, sos.State, sos.SourceEventId, sos.Text));
        Assert.Equal(31.01, sos.Position!.Lat);
        Assert.Equal(40, sos.Data.GetProperty("batteryPct").GetDouble());
        Assert.Equal("critical", Assert.Single(alerts, a => a.Type == "critical-finding").Level);
        var found = Assert.Single(alerts, a => a.Type == "subject-found");
        Assert.True(found.HasReportText);
        Assert.Null(found.Text);
        Assert.Equal("warning", Assert.Single(alerts, a => a.Type == "battery-critical").Level);
        Assert.Equal(5, (await LogAsync(env)).Items.Count(e => e.Type == "priority-event-received" && !e.Data.TryGetProperty("dropped", out _))); // every delivery is logged (the repeat too), but it raised no second alert

        // The same envelope delivered twice (at-least-once) changes nothing (ICD-004 section 2.14).
        var envelope = Envelope(env, TelemetryAlertsConsumer.PriorityEvent, new PriorityEventReceivedData
        {
            EventId = Guid.NewGuid(),
            ParticipationId = p.ParticipationId,
            SourceId = "s",
            SourceType = "simulator",
            DeviceTime = DateTimeOffset.UtcNow,
            Type = "critical-finding",
            ReceivedAt = DateTimeOffset.UtcNow,
        });
        await PriorityAsync(env, p.ParticipationId, "x", replay: envelope);
        await PriorityAsync(env, p.ParticipationId, "x", replay: envelope);
        Assert.Equal(2, (await OfTypeAsync(env, "critical-finding")).Length);
    }

    [Fact]
    public async Task Lost_contact_clears_when_data_returns_and_probably_battery_depleted_replaces_it()
    {
        await using var env = await StartAsync();
        var p = await JoinAsync(env);
        await CommAsync(env, p.ParticipationId, "lost-contact");
        await CommAsync(env, p.ParticipationId, "lost-contact");
        var lost = Assert.Single(await OfTypeAsync(env, "lost-contact"));
        Assert.Equal(("warning", "open"), (lost.Level, lost.State)); // a repeated Warning trigger creates no second alert
        Assert.False(lost.Data.GetProperty("hasPhone").GetBoolean());

        await CommAsync(env, p.ParticipationId, "ok");
        var cleared = Assert.Single(await OfTypeAsync(env, "lost-contact"));
        Assert.Equal(("resolved", "auto-cleared"), (cleared.State, cleared.Resolution!.Cause)); // FR-803 AC 2

        await CommAsync(env, p.ParticipationId, "lost-contact");
        await CommAsync(env, p.ParticipationId, "probably-battery-depleted"); // FR-511 AC 3
        var all = await OfTypeAsync(env, "lost-contact");
        Assert.All(all, a => Assert.Equal("resolved", a.State));
        Assert.Equal("open", Assert.Single(await OfTypeAsync(env, "probably-battery-depleted")).State);
        await CommAsync(env, p.ParticipationId, "no-comms");
        Assert.Equal("auto-cleared", Assert.Single(await OfTypeAsync(env, "probably-battery-depleted")).Resolution!.Cause);
    }

    [Fact]
    public async Task A_false_alarm_cancel_resolves_only_the_senders_own_alert_and_distress_clears()
    {
        await using var env = await StartAsync();
        var a = await JoinAsync(env, name: "A");
        var b = await JoinAsync(env, name: "B");
        var sosEvent = Guid.NewGuid();
        await PriorityAsync(env, a.ParticipationId, "sos", eventId: sosEvent);

        await PriorityAsync(env, b.ParticipationId, "false-alarm-cancel", new { cancelsEventId = sosEvent }); // not the sender
        Assert.Equal("open", Assert.Single(await OfTypeAsync(env, "sos")).State);
        await PriorityAsync(env, a.ParticipationId, "false-alarm-cancel", new { cancelsEventId = Guid.NewGuid() }); // nothing to cancel: only logged
        Assert.Equal("open", Assert.Single(await OfTypeAsync(env, "sos")).State);

        await PriorityAsync(env, a.ParticipationId, "false-alarm-cancel", new { cancelsEventId = sosEvent });
        var sos = Assert.Single(await OfTypeAsync(env, "sos"));
        Assert.Equal(("resolved", "false-alarm"), (sos.State, sos.Resolution!.Cause)); // FR-807 AC 2: In distress is "an open sos alert" (FR-808 AC 1)
    }

    [Fact]
    public async Task Events_for_unknown_participations_and_routine_ones_after_the_end_are_logged_and_dropped()
    {
        await using var env = await StartAsync();
        var p = await JoinAsync(env);
        await PriorityAsync(env, Guid.NewGuid(), "sos");
        await PriorityAsync(env, p.ParticipationId, "check-out");
        await PriorityAsync(env, p.ParticipationId, "battery-critical", battery: 4); // the participation has ended
        await CommAsync(env, p.ParticipationId, "lost-contact");

        Assert.Empty(await OfTypeAsync(env, "sos"));
        Assert.Empty(await OfTypeAsync(env, "battery-critical"));
        Assert.Empty(await OfTypeAsync(env, "lost-contact"));
        Assert.Equal(2, (await LogAsync(env)).Items.Count(e => e.Type == "priority-event-received" && e.Data.TryGetProperty("dropped", out var d) && d.GetBoolean()));
    }

    // OQ-221: a call for help that arrives after the sender's participation ended still raises its alert, marked so.
    [Fact]
    public async Task A_critical_action_after_the_participation_ended_raises_a_marked_alert()
    {
        await using var env = await StartAsync();
        var p = await JoinAsync(env);
        var sos = Guid.NewGuid();
        await PriorityAsync(env, p.ParticipationId, "check-out");

        await PriorityAsync(env, p.ParticipationId, "sos", new { text = "fell" }, sos, battery: 30);
        var alert = Assert.Single(await OfTypeAsync(env, "sos"));
        Assert.True(alert.Data.GetProperty("afterParticipationEnded").GetBoolean());
        Assert.Equal((30d, "open", "fell"), (alert.Data.GetProperty("batteryPct").GetDouble(), alert.State, alert.Text));

        await PriorityAsync(env, p.ParticipationId, "false-alarm-cancel", new { cancelsEventId = sos });
        Assert.Equal("resolved", Assert.Single(await OfTypeAsync(env, "sos")).State);
    }

    // FR-214 AC 1: a closed incident is read-only, also for a late call for help.
    [Fact]
    public async Task A_critical_action_for_a_closed_incident_is_logged_and_dropped()
    {
        await using var env = await StartAsync();
        var p = await JoinAsync(env);
        await CloseAsync(env);

        await PriorityAsync(env, p.ParticipationId, "sos");

        Assert.Empty(await OfTypeAsync(env, "sos"));
        Assert.Single((await LogAsync(env)).Items, e => e.Type == "priority-event-received" && e.Data.TryGetProperty("dropped", out var d) && d.GetBoolean());
    }

    [Fact]
    public async Task A_check_out_ends_the_participation_applies_the_task_outcome_and_raises_the_info_alert()
    {
        await using var env = await StartAsync();
        var p = await JoinAsync(env);
        var task = await ReadAsync<IncidentTask>(await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/tasks"), Body($$"""{"name":"T","type":"area-scan","geometry":{{Inside}},"requestId":"{{Guid.NewGuid()}}"}""")));
        task = await ReadAsync<IncidentTask>(await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/assignments"), Body($$"""{"assignee":{"kind":"participation","id":"{{p.ParticipationId}}"},"expectedVersion":{{task.Version}}}""")));
        task = await ReadAsync<IncidentTask>(await env.Sim.PostAsync(Url($"/v1/assignments/{task.Assignments[^1].AssignmentId}/response"), Body($$"""{"accept":true,"expectedVersion":{{task.Version}}}""")));

        var checkOutEventId = Guid.NewGuid();
        await PriorityAsync(env, p.ParticipationId, "check-out", new { taskOutcome = "partially-completed", reason = "tired" }, checkOutEventId);

        var person = await PersonAsync(env, p.ParticipationId);
        Assert.Equal(("checked-out", "checked-out"), (person.State, person.EndReason)); // FR-317
        var current = (await SnapshotAsync(env)).Tasks!.Single(t => t.TaskId == task.TaskId);
        var outcome = current.Assignments.Single().Outcome!;
        Assert.Equal(("partially-completed", "tired"), (outcome.Code, outcome.Reason)); // FR-408
        var checkedOut = Assert.Single(await OfTypeAsync(env, "participant-checked-out"));
        Assert.Equal(("info", "resolved"), (checkedOut.Level, checkedOut.State));
        Assert.Equal("checked-out", checkedOut.Data.GetProperty("endReason").GetString());
        var reported = Assert.Single(await OfTypeAsync(env, "task-outcome-reported"));
        Assert.Equal("partially-completed", reported.Data.GetProperty("outcome").GetString());

        await PriorityAsync(env, p.ParticipationId, "check-out", eventId: checkOutEventId); // a repeat is a no-op
        Assert.Single(await OfTypeAsync(env, "participant-checked-out"));
        var confirmations = await CheckOutConfirmationsAsync(env, p.ParticipationId);
        var confirmation = Assert.Single(confirmations);
        Assert.False(confirmation.GetProperty("requiresAck").GetBoolean());
        Assert.Equal(checkOutEventId, confirmation.GetProperty("payload").GetProperty("eventId").GetGuid());
    }

    [Fact]
    public async Task Joining_raises_its_info_alerts_and_a_low_battery_at_join_warns()
    {
        await using var env = await StartAsync();
        var trained = await JoinAsync(env, name: "Trained", extra: ""","batteryPctAtJoin":80""");
        var low = await JoinAsync(env, name: "Low", extra: ""","batteryPctAtJoin":5""");
        var casual = await JoinAsync(env, "casual", "Casual");

        var joined = await OfTypeAsync(env, "participant-joined");
        Assert.Equal(2, joined.Length);
        Assert.All(joined, a => Assert.Equal(("info", "resolved", "info"), (a.Level, a.State, a.Resolution!.Cause)));
        var pending = Assert.Single(await OfTypeAsync(env, "join-request-pending"));
        Assert.Equal(casual.ParticipationId, pending.ParticipationId);
        var warning = Assert.Single(await OfTypeAsync(env, "low-battery-at-join"));
        Assert.Equal((low.ParticipationId, "warning", 5), (warning.ParticipationId, warning.Level, warning.Data.GetProperty("batteryPct").GetDouble()));
        Assert.DoesNotContain(await OfTypeAsync(env, "low-battery-at-join"), a => a.ParticipationId == trained.ParticipationId);

        var current = await PersonAsync(env, casual.ParticipationId);
        (await env.Ic.PostAsync(Url($"/v1/participations/{casual.ParticipationId}/approve"), Body($$"""{"expectedVersion":{{current.Version}}}"""))).EnsureSuccessStatusCode();
        Assert.Equal(3, (await OfTypeAsync(env, "participant-joined")).Length); // approval (FR-305 AC 3)

        var searcher = await PersonAsync(env, trained.ParticipationId);
        (await env.Sim.PostAsync(Url($"/v1/participations/{trained.ParticipationId}/state"), Body($$"""{"targetState":"checked-out","expectedVersion":{{searcher.Version}}}"""))).EnsureSuccessStatusCode();
        Assert.Single(await OfTypeAsync(env, "participant-checked-out"));
    }

    [Fact]
    public async Task A_team_without_a_leader_is_raised_on_each_cause_and_cleared_by_a_leader_c2_or_returning_communication()
    {
        await using var env = await StartAsync();
        var leader = await JoinAsync(env, "tl-qualified", "Leader");
        var team = await ReadAsync<Team>(await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/teams"), Body($$"""{"name":"Alpha","requestId":"{{Guid.NewGuid()}}"}""")));
        team = await ReadAsync<Team>(await env.Ic.PutAsync(Url($"/v1/teams/{team.TeamId}/leader"), Body($$"""{"participationId":"{{leader.ParticipationId}}","replace":false,"expectedVersion":{{team.Version}}}""")));
        Assert.Empty(await OfTypeAsync(env, "team-without-leader"));

        // Cause: the leader's communication (FR-314 AC 1), cleared when it returns (AC 4).
        await CommAsync(env, leader.ParticipationId, "lost-contact");
        var byComm = Assert.Single(await OfTypeAsync(env, "team-without-leader"));
        Assert.Equal(("warning", "lost-contact", team.TeamId), (byComm.Level, byComm.Data.GetProperty("cause").GetString(), byComm.TeamId));
        await CommAsync(env, leader.ParticipationId, "ok");
        Assert.Equal("auto-cleared", Assert.Single(await OfTypeAsync(env, "team-without-leader")).Resolution!.Cause);

        // Cause: the leader is released (leaderMissingSince), cleared by appointing another leader.
        var released = await PersonAsync(env, leader.ParticipationId);
        (await env.Ic.PostAsync(Url($"/v1/participations/{leader.ParticipationId}/release"), Body($$"""{"expectedVersion":{{released.Version}}}"""))).EnsureSuccessStatusCode();
        var open = (await OfTypeAsync(env, "team-without-leader")).Single(a => a.State == "open");
        Assert.Equal("released", open.Data.GetProperty("cause").GetString());
        var successor = await JoinAsync(env, "tl-qualified", "Successor");
        team = (await SnapshotAsync(env)).Teams!.Single();
        (await env.Ic.PutAsync(Url($"/v1/teams/{team.TeamId}/leader"), Body($$"""{"participationId":"{{successor.ParticipationId}}","replace":false,"expectedVersion":{{team.Version}}}"""))).EnsureSuccessStatusCode();
        Assert.DoesNotContain(await OfTypeAsync(env, "team-without-leader"), a => a.State == "open");

        // Cause: supervision by C2 clears it too (FR-314 AC 3).
        await CommAsync(env, successor.ParticipationId, "probably-battery-depleted");
        Assert.Single(await OfTypeAsync(env, "team-without-leader"), a => a.State == "open");
        team = (await SnapshotAsync(env)).Teams!.Single();
        (await env.Ic.PatchAsync(Url($"/v1/teams/{team.TeamId}"), Body($$"""{"supervisionMode":"c2","expectedVersion":{{team.Version}}}"""))).EnsureSuccessStatusCode();
        Assert.DoesNotContain(await OfTypeAsync(env, "team-without-leader"), a => a.State == "open");
    }

    [Fact]
    public async Task Team_invitation_and_assignment_answers_raise_their_info_alerts()
    {
        await using var env = await StartAsync();
        var invitee = await JoinAsync(env, name: "Invitee");
        var team = await ReadAsync<Team>(await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/teams"), Body($$"""{"name":"Bravo","requestId":"{{Guid.NewGuid()}}"}""")));
        team = await ReadAsync<Team>(await env.Ic.PostAsync(Url($"/v1/teams/{team.TeamId}/invitations"), Body($$"""{"participationId":"{{invitee.ParticipationId}}","expectedVersion":{{team.Version}}}""")));
        var invitation = team.Invitations.Single();
        (await env.Sim.PostAsync(Url($"/v1/team-invitations/{invitation.InvitationId}/response"), Body($$"""{"accept":false,"expectedVersion":{{team.Version}}}"""))).EnsureSuccessStatusCode();
        var declined = Assert.Single(await OfTypeAsync(env, "team-invitation-declined"));
        Assert.Equal((invitee.ParticipationId, invitation.InvitationId), (declined.ParticipationId, declined.Data.GetProperty("invitationId").GetGuid())); // FR-310 AC 3

        var task = await ReadAsync<IncidentTask>(await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/tasks"), Body($$"""{"name":"T","type":"area-scan","geometry":{{Inside}},"requestId":"{{Guid.NewGuid()}}"}""")));
        task = await ReadAsync<IncidentTask>(await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/assignments"), Body($$"""{"assignee":{"kind":"participation","id":"{{invitee.ParticipationId}}"},"expectedVersion":{{task.Version}}}""")));
        task = await ReadAsync<IncidentTask>(await env.Sim.PostAsync(Url($"/v1/assignments/{task.Assignments[^1].AssignmentId}/response"), Body($$"""{"accept":false,"reason":"too far","expectedVersion":{{task.Version}}}""")));
        var rejected = Assert.Single(await OfTypeAsync(env, "assignment-rejected"));
        Assert.Equal(("too far", task.TaskId), (rejected.Text, rejected.TaskId));

        task = await ReadAsync<IncidentTask>(await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/assignments"), Body($$"""{"assignee":{"kind":"participation","id":"{{invitee.ParticipationId}}"},"expectedVersion":{{task.Version}}}""")));
        task = await ReadAsync<IncidentTask>(await env.Sim.PostAsync(Url($"/v1/assignments/{task.Assignments[^1].AssignmentId}/response"), Body($$"""{"accept":true,"expectedVersion":{{task.Version}}}""")));
        Assert.Single(await OfTypeAsync(env, "assignment-accepted"));
        await ReadAsync<IncidentTask>(await env.Sim.PostAsync(Url($"/v1/assignments/{task.Assignments.Single(a => a.State == "accepted").AssignmentId}/outcome"), Body($$"""{"outcome":"completed","expectedVersion":{{task.Version}}}""")));
        Assert.Equal("completed", Assert.Single(await OfTypeAsync(env, "task-outcome-reported")).Data.GetProperty("outcome").GetString());
    }

    [Fact]
    public async Task The_tl_qualification_revoked_hook_raises_a_warning_through_the_alerts_interface()
    {
        await using var env = await StartAsync();
        var p = await JoinAsync(env, "tl-qualified", "Leader");
        await using var scope = env.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AlertsDbContext>();
        await using var transaction = await db.Database.BeginTransactionAsync();
        await scope.ServiceProvider.GetRequiredService<IAlerts>().RaiseAsync(db, new RaiseAlert(env.Incident, AlertTypes.TlQualificationRevoked, "system", DateTimeOffset.UtcNow, ParticipationId: p.ParticipationId), default);
        await transaction.CommitAsync();

        Assert.Equal("warning", Assert.Single(await OfTypeAsync(env, "tl-qualification-revoked")).Level);
    }
}
