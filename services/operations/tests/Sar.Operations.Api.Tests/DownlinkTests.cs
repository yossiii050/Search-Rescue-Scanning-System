using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Sar.Contracts;
using Sar.Operations.Alerts;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.Participation.Contracts;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;
using ParticipationModel = Sar.Contracts.Participation;

namespace Sar.Operations.Api.Tests;

/// <summary>S7-05 (#316): downlink queues, Team Leader copies, field notifications, critical broadcasts, delivery status (FR-509, FR-805, FR-808, FR-810, FR-811, FR-211 AC 2; ICD-004 sections 1.19, 1.20; ADR-0025 rules 12-16).</summary>
[Collection("infrastructure")]
public sealed class DownlinkTests(InfrastructureFixture infra)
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

    private async Task<Env> StartAsync(Dictionary<string, string?>? extra = null)
    {
        var factory = await OperationsFactory.CreateAsync(infra, extra: extra);
        using var ic = factory.ClientFor("ic");
        using var response = await ic.PostAsync(Url("/v1/incidents"), Body("""{"name":"Downlink","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        return new Env(factory, (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!.IncidentId);
    }

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, text);
        return JsonSerializer.Deserialize<T>(text, Json)!;
    }

    private static async Task<ParticipationModel> JoinAsync(Env env, string trust = "trained", string name = "Searcher") =>
        await ReadAsync<ParticipationModel>(await env.Sim.PostAsync(Url($"/v1/incidents/{env.Incident}/simulated-participations"),
            Body($$"""{"displayName":"{{name}}","requestId":"{{Guid.NewGuid()}}","trustLevel":"{{trust}}"}""")));

    private static async Task<Team> NewTeamAsync(Env env, string name) =>
        await ReadAsync<Team>(await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/teams"), Body($$"""{"name":"{{name}}","requestId":"{{Guid.NewGuid()}}"}""")));

    private static async Task<Team> AppointAsync(Env env, Team team, ParticipationModel leader) =>
        await ReadAsync<Team>(await env.Ic.PutAsync(Url($"/v1/teams/{team.TeamId}/leader"), Body($$"""{"participationId":"{{leader.ParticipationId}}","replace":false,"expectedVersion":{{team.Version}}}""")));

    private static async Task<ParticipationModel> MoveAsync(Env env, ParticipationModel p, Guid? team)
    {
        var current = (await SnapshotAsync(env)).Participants.Single(x => x.ParticipationId == p.ParticipationId);
        return await ReadAsync<ParticipationModel>(await env.Ic.PutAsync(Url($"/v1/participations/{p.ParticipationId}/team"), Body($$"""{"teamId":{{(team is null ? "null" : $"\"{team}\"")}},"expectedVersion":{{current.Version}}}""")));
    }

    private static async Task<OperationsSnapshot> SnapshotAsync(Env env) =>
        (await env.Ic.GetFromJsonAsync<OperationsSnapshot>(Url($"/v1/c2/incidents/{env.Incident}/operations-snapshot"), Json))!;

    private sealed record Queued(long Seq, string Type, bool RequiresAck, JsonElement Message, DateTimeOffset? DeliveredAt, DateTimeOffset? AcknowledgedAt)
    {
        public JsonElement Payload => Message.GetProperty("payload");
    }

    private static async Task<List<Queued>> QueueAsync(Env env, Guid participation)
    {
        await using var scope = env.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AlertsDbContext>();
        var rows = await db.DownlinkMessages.AsNoTracking().Where(m => m.ParticipationId == participation).OrderBy(m => m.RecipientSeq).ToListAsync();
        return [.. rows.Select(r => new Queued(r.RecipientSeq, r.Type, r.RequiresAck, JsonDocument.Parse(r.MessageJson).RootElement.Clone(), r.DeliveredAt, r.AcknowledgedAt))];
    }

    private static async Task<List<Queued>> NotificationsAsync(Env env, Guid participation, string code) =>
        [.. (await QueueAsync(env, participation)).Where(q => q.Type == "field-notification" && q.Payload.GetProperty("code").GetString() == code)];

    private static async Task SosAsync(Env env, Guid participation, Guid? eventId = null, string type = "sos")
    {
        var data = new PriorityEventReceivedData
        {
            EventId = eventId ?? Guid.NewGuid(),
            ParticipationId = participation,
            SourceId = "s",
            SourceType = "simulator",
            DeviceTime = DateTimeOffset.UtcNow,
            Position = new PriorityPosition { Lat = 31.01, Lon = 34.95, HorizontalAccuracyM = 5 },
            Type = type,
            ReceivedAt = DateTimeOffset.UtcNow,
        };
        await using var scope = env.Factory.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<TelemetryAlertsProcessor>().PriorityEventAsync(
            new EventEnvelope { Id = Guid.NewGuid(), Type = TelemetryAlertsConsumer.PriorityEvent, Source = "telemetry", Time = DateTimeOffset.UtcNow, IncidentId = env.Incident, Data = JsonSerializer.SerializeToElement(data, Json) }, default);
    }

    private static async Task AckAsync(Env env, Guid participation, long through, params Guid[] userAcknowledged)
    {
        var data = new DownlinkAcknowledgedData { ParticipationId = participation, ThroughSeq = through, UserAcknowledgedMessageIds = userAcknowledged };
        await using var scope = env.Factory.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<TelemetryAlertsProcessor>().DownlinkAcknowledgedAsync(
            new EventEnvelope { Id = Guid.NewGuid(), Type = TelemetryAlertsConsumer.DownlinkAck, Source = "telemetry", Time = DateTimeOffset.UtcNow, IncidentId = env.Incident, Data = JsonSerializer.SerializeToElement(data, Json) }, default);
    }

    private static async Task<List<Alert>> AlertsAsync(Env env) => [.. (await env.Ic.GetFromJsonAsync<AlertList>(Url($"/v1/incidents/{env.Incident}/alerts?state=all&limit=200"), Json))!.Items];

    [Fact]
    public async Task Recipient_sequences_are_contiguous_under_parallel_commands_and_a_rolled_back_cause_leaves_no_gap()
    {
        await using var env = await StartAsync();
        var participation = Guid.NewGuid();
        await Task.WhenAll(Enumerable.Range(0, 24).Select(async i =>
        {
            await using var scope = env.Factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AlertsDbContext>();
            await using var transaction = await db.Database.BeginTransactionAsync();
            await scope.ServiceProvider.GetRequiredService<IDownlink>().NotifyAsync(db, new FieldNotification(env.Incident, participation, FieldNotificationCodes.TeamInvitation), DateTimeOffset.UtcNow, default);
            if (i % 5 == 3)
            {
                await transaction.RollbackAsync();
            }
            else
            {
                await transaction.CommitAsync();
            }
        }));

        var seqs = (await QueueAsync(env, participation)).Select(q => q.Seq).ToList();
        Assert.Equal(Enumerable.Range(1, seqs.Count).Select(i => (long)i), seqs); // contiguous from 1, whatever the interleaving
        Assert.Equal(24 - 5, seqs.Count); // the five rolled-back causes took nothing
    }

    [Fact]
    public async Task Team_Leader_copies_follow_rule_13_and_the_sender_hears_how_their_event_was_resolved()
    {
        await using var env = await StartAsync();
        var leader = await JoinAsync(env, "tl-qualified", "Leader");
        var member = await JoinAsync(env, name: "Member");
        var loner = await JoinAsync(env, name: "Loner");
        var team = await AppointAsync(env, await NewTeamAsync(env, "Alpha"), leader);
        member = await MoveAsync(env, member, team.TeamId);
        var teamless = await AppointAsync(env, await NewTeamAsync(env, "Bravo"), await JoinAsync(env, "tl-qualified", "Other leader"));
        _ = teamless;

        var sosEvent = Guid.NewGuid();
        await SosAsync(env, member.ParticipationId, sosEvent);
        var copy = Assert.Single(await QueueAsync(env, leader.ParticipationId), q => q.Type == "alert");
        Assert.Equal(("sos", "critical", "open", false, member.ParticipationId), (copy.Payload.GetProperty("type").GetString(), copy.Payload.GetProperty("level").GetString(), copy.Payload.GetProperty("state").GetString(), copy.Payload.GetProperty("isAcknowledged").GetBoolean(), copy.Payload.GetProperty("concernsParticipationId").GetGuid()));
        Assert.False(copy.RequiresAck);
        Assert.DoesNotContain(await QueueAsync(env, member.ParticipationId), q => q.Type == "alert"); // the sender never gets a copy of their own alert

        await SosAsync(env, leader.ParticipationId); // the leader's own SOS: no copy to the leader
        Assert.Single(await QueueAsync(env, leader.ParticipationId), q => q.Type == "alert");
        await SosAsync(env, loner.ParticipationId); // no team, so no leader: no copy and no failure
        Assert.DoesNotContain(await QueueAsync(env, loner.ParticipationId), q => q.Type == "alert");

        var sos = (await AlertsAsync(env)).Single(a => a.Type == "sos" && a.SourceEventId == sosEvent);
        using var acknowledged = await env.Ic.PostAsync(Url($"/v1/alerts/{sos.AlertId}/acknowledge"), Body($$"""{"expectedVersion":{{sos.Version}}}"""));
        var acked = await ReadAsync<Alert>(acknowledged);
        using var resolved = await env.Ic.PostAsync(Url($"/v1/alerts/{sos.AlertId}/resolve-sos"), Body($$"""{"note":"safe","expectedVersion":{{acked.Version}}}"""));
        resolved.EnsureSuccessStatusCode();

        var copies = (await QueueAsync(env, leader.ParticipationId)).Where(q => q.Type == "alert" && q.Payload.GetProperty("alertId").GetGuid() == sos.AlertId).ToList();
        Assert.Equal([("open", false), ("open", true), ("resolved", true)], copies.Select(c => (c.Payload.GetProperty("state").GetString()!, c.Payload.GetProperty("isAcknowledged").GetBoolean())).ToList());
        var resolvedToSender = Assert.Single(await QueueAsync(env, member.ParticipationId), q => q.Type == "priority-event-resolved");
        Assert.Equal((sosEvent, "sos", "resolved"), (resolvedToSender.Payload.GetProperty("eventId").GetGuid(), resolvedToSender.Payload.GetProperty("eventType").GetString(), resolvedToSender.Payload.GetProperty("cause").GetString()));
        Assert.False(resolvedToSender.RequiresAck);
    }

    [Fact]
    public async Task A_subject_found_copy_goes_to_the_leader_only_if_the_leader_may_receive_it()
    {
        await using var with = await StartAsync();
        var leader = await JoinAsync(with, "tl-qualified", "Leader");
        var member = await JoinAsync(with, name: "Member");
        var team = await AppointAsync(with, await NewTeamAsync(with, "Alpha"), leader);
        await MoveAsync(with, member, team.TeamId);
        await SosAsync(with, member.ParticipationId, type: "subject-found");
        var found = Assert.Single(await QueueAsync(with, leader.ParticipationId), q => q.Type == "alert");
        Assert.Equal("subject-found", found.Payload.GetProperty("type").GetString());

        // A leader bundle without alerts.subjectfound.receive gets no copy (ADR-0025 rules 6, 13), but the critical-finding copy still arrives.
        await using var without = await StartAsync(new Dictionary<string, string?>
        {
            ["Sar:Authorization:Bundles:tl-plain:0:Capability"] = "c2.view",
            ["Sar:Operations:Alerts:TeamLeaderBundle"] = "tl-plain",
        });
        var leader2 = await JoinAsync(without, "tl-qualified", "Leader");
        var member2 = await JoinAsync(without, name: "Member");
        var team2 = await AppointAsync(without, await NewTeamAsync(without, "Alpha"), leader2);
        await MoveAsync(without, member2, team2.TeamId);
        await SosAsync(without, member2.ParticipationId, type: "subject-found");
        await SosAsync(without, member2.ParticipationId, type: "critical-finding");
        var copies = (await QueueAsync(without, leader2.ParticipationId)).Where(q => q.Type == "alert").ToList();
        Assert.Equal("critical-finding", Assert.Single(copies).Payload.GetProperty("type").GetString());
    }

    [Fact]
    public async Task Every_field_notification_code_is_produced_by_its_hook()
    {
        await using var env = await StartAsync();
        var leader = await JoinAsync(env, "tl-qualified", "Leader");
        var invitee = await JoinAsync(env, name: "Invitee");
        var mover = await JoinAsync(env, name: "Mover");
        var team = await AppointAsync(env, await NewTeamAsync(env, "Alpha"), leader);
        var other = await NewTeamAsync(env, "Bravo");

        // FR-310 AC 1 and AC 3: the Team Leader is the inviter, so the decline is told to them (ICD-004 section 1.20).
        await using (var scope = env.Factory.Services.CreateAsyncScope())
        {
            var teams = scope.ServiceProvider.GetRequiredService<ITeamService>();
            var sent = await teams.InviteAsync(team.TeamId, new InviteToTeamRequest { ParticipationId = invitee.ParticipationId, ExpectedVersion = team.Version }, "leader", CancellationToken.None, leader.ParticipationId);
            team = sent.Team!;
        }

        var invitation = team.Invitations.Single();
        var invited = Assert.Single(await NotificationsAsync(env, invitee.ParticipationId, FieldNotificationCodes.TeamInvitation));
        Assert.Equal((team.TeamId, invitation.InvitationId), (invited.Payload.GetProperty("refs").GetProperty("teamId").GetGuid(), invited.Payload.GetProperty("refs").GetProperty("invitationId").GetGuid()));
        (await env.Sim.PostAsync(Url($"/v1/team-invitations/{invitation.InvitationId}/response"), Body($$"""{"accept":false,"expectedVersion":{{team.Version}}}"""))).EnsureSuccessStatusCode();
        Assert.Single(await NotificationsAsync(env, leader.ParticipationId, FieldNotificationCodes.TeamInvitationDeclined));

        // FR-313 AC 1: the moved participation and the leaders of the old and the new team.
        var inTeam = await MoveAsync(env, mover, team.TeamId);
        _ = await MoveAsync(env, inTeam, other.TeamId);
        Assert.Equal(2, (await NotificationsAsync(env, mover.ParticipationId, FieldNotificationCodes.TeamChanged)).Count);
        Assert.Equal(2, (await NotificationsAsync(env, leader.ParticipationId, FieldNotificationCodes.TeamChanged)).Count); // told of the arrival and of the departure

        // FR-411 and ADR-0024: an assignment is offered, ends, and the task is suspended (FR-412 AC 2).
        var task = await ReadAsync<IncidentTask>(await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/tasks"), Body($$"""{"name":"T","type":"area-scan","geometry":{{Inside}},"requestId":"{{Guid.NewGuid()}}"}""")));
        task = await ReadAsync<IncidentTask>(await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/assignments"), Body($$"""{"assignee":{"kind":"participation","id":"{{invitee.ParticipationId}}"},"expectedVersion":{{task.Version}}}""")));
        var offered = Assert.Single(await NotificationsAsync(env, invitee.ParticipationId, FieldNotificationCodes.AssignmentOffered));
        Assert.Equal(task.TaskId, offered.Payload.GetProperty("refs").GetProperty("taskId").GetGuid());
        task = await ReadAsync<IncidentTask>(await env.Sim.PostAsync(Url($"/v1/assignments/{task.Assignments[^1].AssignmentId}/response"), Body($$"""{"accept":true,"expectedVersion":{{task.Version}}}""")));
        task = await ReadAsync<IncidentTask>(await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/suspend"), Body($$"""{"reason":"weather","expectedVersion":{{task.Version}}}""")));
        var ended = Assert.Single(await NotificationsAsync(env, invitee.ParticipationId, FieldNotificationCodes.AssignmentEnded));
        Assert.Equal("task-suspended", ended.Payload.GetProperty("data").GetProperty("endReason").GetString());
        Assert.Single(await NotificationsAsync(env, invitee.ParticipationId, FieldNotificationCodes.TaskSuspended));

        // FR-318 AC 1.
        var current = (await SnapshotAsync(env)).Participants.Single(p => p.ParticipationId == invitee.ParticipationId);
        (await env.Ic.PostAsync(Url($"/v1/participations/{invitee.ParticipationId}/release"), Body($$"""{"expectedVersion":{{current.Version}}}"""))).EnsureSuccessStatusCode();
        Assert.Single(await NotificationsAsync(env, invitee.ParticipationId, FieldNotificationCodes.ParticipationReleased));

        // FR-314: a leaderless team tells its members.
        var member = await JoinAsync(env, name: "Member");
        _ = await MoveAsync(env, member, team.TeamId);
        var leaderState = (await SnapshotAsync(env)).Participants.Single(p => p.ParticipationId == leader.ParticipationId);
        (await env.Ic.PostAsync(Url($"/v1/participations/{leader.ParticipationId}/release"), Body($$"""{"expectedVersion":{{leaderState.Version}}}"""))).EnsureSuccessStatusCode();
        var leaderless = Assert.Single(await NotificationsAsync(env, member.ParticipationId, FieldNotificationCodes.TeamWithoutLeader));
        Assert.Equal("released", leaderless.Payload.GetProperty("data").GetProperty("cause").GetString());
    }

    [Fact]
    public async Task A_broadcast_goes_to_the_non_terminal_approved_participations_in_scope_and_its_status_comes_only_from_acknowledgements()
    {
        await using var env = await StartAsync();
        var leader = await JoinAsync(env, "tl-qualified", "Leader");
        var member = await JoinAsync(env, name: "Member");
        var outsider = await JoinAsync(env, name: "Outsider");
        var casual = await JoinAsync(env, "casual", "Casual"); // pending approval
        var gone = await JoinAsync(env, name: "Gone");
        var team = await AppointAsync(env, await NewTeamAsync(env, "Alpha"), leader);
        await MoveAsync(env, member, team.TeamId);
        var goneState = (await SnapshotAsync(env)).Participants.Single(p => p.ParticipationId == gone.ParticipationId);
        (await env.Ic.PostAsync(Url($"/v1/participations/{gone.ParticipationId}/release"), Body($$"""{"expectedVersion":{{goneState.Version}}}"""))).EnsureSuccessStatusCode();

        var removed = await JoinAsync(env, name: "Removed");
        var removedState = (await SnapshotAsync(env)).Participants.Single(p => p.ParticipationId == removed.ParticipationId);
        (await env.Ic.PostAsync(Url($"/v1/participations/{removed.ParticipationId}/remove"), Body($$"""{"reason":"misconduct","expectedVersion":{{removedState.Version}}}"""))).EnsureSuccessStatusCode(); // still listed for accountability, not a recipient

        var requestId = Guid.NewGuid();
        using var sent = await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/broadcasts"), Body($$"""{"scope":{"kind":"team","teamId":"{{team.TeamId}}"},"text":"Hold position","templateCode":"stop-and-hold-position","requestId":"{{requestId}}"}"""));
        Assert.Equal(HttpStatusCode.Created, sent.StatusCode);
        var broadcast = await ReadAsync<Broadcast>(sent);
        Assert.Equal(new[] { leader.ParticipationId, member.ParticipationId }.Order(), broadcast.Recipients.Select(r => r.ParticipationId).Order()); // the team only: not the outsider, the pending casual, or the released one
        Assert.All(broadcast.Recipients, r => Assert.Equal("pending", r.Status)); // never "delivered" from a send (FR-509 AC 3)
        var message = Assert.Single(await QueueAsync(env, member.ParticipationId), q => q.Type == "critical-broadcast");
        Assert.True(message.RequiresAck);
        Assert.Equal(("Hold position", "stop-and-hold-position", broadcast.BroadcastId), (message.Payload.GetProperty("text").GetString(), message.Payload.GetProperty("templateCode").GetString(), message.Payload.GetProperty("broadcastId").GetGuid()));
        Assert.True(ContractSchemas.Validate("downlink", "DownlinkMessage", message.Message.GetRawText()).IsValid);

        // The same request id returns the original (200), the queue gets nothing more.
        using var again = await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/broadcasts"), Body($$"""{"scope":{"kind":"team","teamId":"{{team.TeamId}}"},"text":"Hold position","templateCode":"stop-and-hold-position","requestId":"{{requestId}}"}"""));
        Assert.Equal(HttpStatusCode.OK, again.StatusCode);
        Assert.Equal(broadcast.BroadcastId, (await ReadAsync<Broadcast>(again)).BroadcastId);
        Assert.Single(await QueueAsync(env, member.ParticipationId), q => q.Type == "critical-broadcast");

        // All scope: everyone non-terminal and approved, not the pending casual and not the released one (ADR-0025 rule 16).
        var all = await ReadAsync<Broadcast>(await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/broadcasts"), Body($$"""{"scope":{"kind":"all"},"text":"Everyone","requestId":"{{Guid.NewGuid()}}"}""")));
        Assert.Equal(new[] { leader.ParticipationId, member.ParticipationId, outsider.ParticipationId }.Order(), all.Recipients.Select(r => r.ParticipationId).Order());
        Assert.DoesNotContain(await QueueAsync(env, casual.ParticipationId), q => q.Type == "critical-broadcast");

        // Status: delivered from throughSeq, acknowledged from the user acknowledgement; each change publishes a new version.
        var before = (await env.Ic.GetFromJsonAsync<BroadcastList>(Url($"/v1/incidents/{env.Incident}/broadcasts"), Json))!.Items.Single(b => b.BroadcastId == broadcast.BroadcastId);
        await AckAsync(env, member.ParticipationId, message.Seq);
        var delivered = (await env.Ic.GetFromJsonAsync<BroadcastList>(Url($"/v1/incidents/{env.Incident}/broadcasts"), Json))!.Items.Single(b => b.BroadcastId == broadcast.BroadcastId);
        Assert.Equal(("delivered", "pending"), (delivered.Recipients.Single(r => r.ParticipationId == member.ParticipationId).Status, delivered.Recipients.Single(r => r.ParticipationId == leader.ParticipationId).Status));
        Assert.True(delivered.Version > before.Version);
        await AckAsync(env, member.ParticipationId, message.Seq, message.Message.GetProperty("messageId").GetGuid());
        var acknowledged = (await env.Ic.GetFromJsonAsync<BroadcastList>(Url($"/v1/incidents/{env.Incident}/broadcasts"), Json))!.Items.Single(b => b.BroadcastId == broadcast.BroadcastId);
        var recipient = acknowledged.Recipients.Single(r => r.ParticipationId == member.ParticipationId);
        Assert.Equal("acknowledged", recipient.Status);
        Assert.NotNull(recipient.AcknowledgedAt);
        Assert.True(acknowledged.Version > delivered.Version);
        var snapshot = await SnapshotAsync(env);
        Assert.Equal(2, snapshot.Broadcasts!.Count);
    }

    [Fact]
    public async Task Closing_a_reported_task_tells_the_participations_that_worked_on_it()
    {
        await using var env = await StartAsync();
        var p = await JoinAsync(env);
        var task = await ReadAsync<IncidentTask>(await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/tasks"), Body($$"""{"name":"T","type":"area-scan","geometry":{{Inside}},"requestId":"{{Guid.NewGuid()}}"}""")));
        task = await ReadAsync<IncidentTask>(await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/assignments"), Body($$"""{"assignee":{"kind":"participation","id":"{{p.ParticipationId}}"},"expectedVersion":{{task.Version}}}""")));
        task = await ReadAsync<IncidentTask>(await env.Sim.PostAsync(Url($"/v1/assignments/{task.Assignments[^1].AssignmentId}/response"), Body($$"""{"accept":true,"expectedVersion":{{task.Version}}}""")));
        task = await ReadAsync<IncidentTask>(await env.Sim.PostAsync(Url($"/v1/assignments/{task.Assignments.Single(a => a.State == "accepted").AssignmentId}/outcome"), Body($$"""{"outcome":"completed","expectedVersion":{{task.Version}}}""")));
        await ReadAsync<IncidentTask>(await env.Ic.PostAsync(Url($"/v1/tasks/{task.TaskId}/close"), Body($$"""{"expectedVersion":{{task.Version}}}""")));

        var closed = Assert.Single(await NotificationsAsync(env, p.ParticipationId, FieldNotificationCodes.TaskClosed));
        Assert.Equal(task.TaskId, closed.Payload.GetProperty("refs").GetProperty("taskId").GetGuid());
    }

    [Fact]
    public async Task A_broadcast_without_recipients_an_unknown_team_or_a_closed_incident_is_rejected()
    {
        await using var env = await StartAsync();
        using var none = await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/broadcasts"), Body($$"""{"scope":{"kind":"all"},"text":"Anyone?","requestId":"{{Guid.NewGuid()}}"}"""));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, none.StatusCode);
        Assert.Contains("broadcast.no-recipients", await none.Content.ReadAsStringAsync());
        _ = await JoinAsync(env);
        using var team = await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/broadcasts"), Body($$"""{"scope":{"kind":"team","teamId":"{{Guid.NewGuid()}}"},"text":"Who?","requestId":"{{Guid.NewGuid()}}"}"""));
        Assert.Equal(HttpStatusCode.NotFound, team.StatusCode);
        using var bad = await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/broadcasts"), Body($$"""{"scope":{"kind":"all"},"text":"","requestId":"{{Guid.NewGuid()}}"}"""));
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        using var viewer = env.Factory.ClientFor("casual");
        using var denied = await viewer.PostAsync(Url($"/v1/incidents/{env.Incident}/broadcasts"), Body($$"""{"scope":{"kind":"all"},"text":"No","requestId":"{{Guid.NewGuid()}}"}"""));
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
    }

    [Fact]
    public async Task Ending_the_search_sends_the_search_ended_return_broadcast_in_the_same_transaction_without_incident_details()
    {
        await using var env = await StartAsync();
        var current = (await SnapshotAsync(env)).Incident;
        using (var empty = await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/end-search"), Body($$"""{"expectedVersion":{{current.Version}}}""")))
        {
            empty.EnsureSuccessStatusCode();
        }

        Assert.Empty((await SnapshotAsync(env)).Broadcasts ?? []); // no recipients, no broadcast

        await using var env2 = await StartAsync();
        var p = await JoinAsync(env2);
        var incident = (await SnapshotAsync(env2)).Incident;
        using var ended = await env2.Ic.PostAsync(Url($"/v1/incidents/{env2.Incident}/end-search"), Body($$"""{"expectedVersion":{{incident.Version}}}"""));
        ended.EnsureSuccessStatusCode();

        var broadcast = Assert.Single((await SnapshotAsync(env2)).Broadcasts!);
        Assert.Equal(("search-ended-return", "search-ended-return", "system", "all"), (broadcast.TemplateCode, broadcast.Text, broadcast.CreatedBy, broadcast.Scope.Kind));
        Assert.Equal(p.ParticipationId, Assert.Single(broadcast.Recipients).ParticipationId);
        var message = Assert.Single(await QueueAsync(env2, p.ParticipationId), q => q.Type == "critical-broadcast");
        Assert.True(message.RequiresAck);
        Assert.DoesNotContain("incident", message.Message.GetRawText(), StringComparison.OrdinalIgnoreCase); // FR-211 AC 2: nothing about the incident travels with it
    }
}
