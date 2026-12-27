using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Npgsql;
using Sar.Contracts;
using Sar.Testing;
using ParticipationModel = Sar.Contracts.Participation;

namespace Sar.Operations.Api.Tests;

/// <summary>S6-03 (#218): teams (FR-309, FR-310, FR-311 AC 3, FR-313, FR-314 AC 2-4, FR-315, FR-709, FR-902; ICD-004 section 1.15, ADR-0024 rules 2-6).</summary>
[Collection("infrastructure")]
public sealed class TeamTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static Uri Url(string path) => new(path, UriKind.Relative);

    private sealed class Env(OperationsFactory factory, Guid incident, long incidentVersion)
    {
        public OperationsFactory Factory { get; } = factory;

        public Guid Incident { get; } = incident;

        public long IncidentVersion { get; } = incidentVersion;

        public HttpClient Ic { get; } = factory.ClientFor("ic");

        public HttpClient Controller { get; } = factory.ClientFor("controller");
    }

    private async Task<Env> StartAsync()
    {
        var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        using var response = await ic.PostAsync(Url("/v1/incidents"), Body("""{"name":"Teams","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        var incident = (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
        return new Env(factory, incident.IncidentId, incident.Version);
    }

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response, string? schema = null)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, text);
        if (schema is not null)
        {
            var contract = ContractSchemas.Validate("operations", schema, text);
            Assert.True(contract.IsValid, string.Join("; ", contract.Errors));
        }

        return JsonSerializer.Deserialize<T>(text, Json)!;
    }

    private static async Task<string?> ReasonOf(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    private static async Task<Team> CreateTeamAsync(Env env, string name = "Alpha")
    {
        using var response = await env.Ic.PostAsync(Url($"/v1/incidents/{env.Incident}/teams"), Body($$"""{"name":"{{name}}","requestId":"{{Guid.NewGuid()}}"}"""));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return await ReadAsync<Team>(response, "Team");
    }

    private static async Task<ParticipationModel> JoinAsync(Env env, string trust = "trained", string name = "Searcher")
    {
        using var response = await env.Controller.PostAsync(Url($"/v1/incidents/{env.Incident}/simulated-participations"),
            Body($$"""{"displayName":"{{name}}","requestId":"{{Guid.NewGuid()}}","trustLevel":"{{trust}}"}"""));
        return await ReadAsync<ParticipationModel>(response);
    }

    private static async Task<ParticipationModel> ApproveAsync(Env env, ParticipationModel p)
    {
        using var response = await env.Ic.PostAsync(Url($"/v1/participations/{p.ParticipationId}/approve"), Body($$"""{"expectedVersion":{{p.Version}}}"""));
        return await ReadAsync<ParticipationModel>(response);
    }

    private static Task<HttpResponseMessage> LeaderAsync(Env env, Team team, Guid participation, bool replace = false) =>
        env.Ic.PutAsync(Url($"/v1/teams/{team.TeamId}/leader"), Body($$"""{"participationId":"{{participation}}","replace":{{(replace ? "true" : "false")}},"expectedVersion":{{team.Version}}}"""));

    private static Task<HttpResponseMessage> InviteAsync(Env env, Team team, Guid participation) =>
        env.Ic.PostAsync(Url($"/v1/teams/{team.TeamId}/invitations"), Body($$"""{"participationId":"{{participation}}","expectedVersion":{{team.Version}}}"""));

    private static Task<HttpResponseMessage> MoveAsync(Env env, ParticipationModel p, Guid? team) =>
        env.Ic.PutAsync(Url($"/v1/participations/{p.ParticipationId}/team"), Body($$"""{"teamId":{{(team is null ? "null" : $"\"{team}\"")}},"expectedVersion":{{p.Version}}}"""));

    private static async Task<Team> GetTeamAsync(Env env, Guid teamId) =>
        (await env.Ic.GetFromJsonAsync<OperationsSnapshot>(Url($"/v1/c2/incidents/{env.Incident}/operations-snapshot"), Json))!.Teams!.Single(t => t.TeamId == teamId);

    private static async Task<ParticipationModel> GetParticipantAsync(Env env, Guid id)
    {
        var s = (await env.Ic.GetFromJsonAsync<OperationsSnapshot>(Url($"/v1/c2/incidents/{env.Incident}/operations-snapshot"), Json))!.Participants.Single(p => p.ParticipationId == id);
        return new ParticipationModel { ParticipationId = s.ParticipationId, IncidentId = env.Incident, DisplayName = s.DisplayName, State = s.State, TrustLevel = s.TrustLevel, IsSimulated = s.IsSimulated, TeamId = s.TeamId, Version = s.Version };
    }

    private static async Task<LogPage> LogAsync(Env env) => (await env.Ic.GetFromJsonAsync<LogPage>(Url($"/v1/incidents/{env.Incident}/log?limit=200"), Json))!;

    private static async Task<int> OutboxAsync(OperationsFactory factory, string like)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand($"SELECT count(*) FROM participation.outbox WHERE payload::jsonb->>'type' = '{like}'", connection);
        return Convert.ToInt32(await command.ExecuteScalarAsync(), System.Globalization.CultureInfo.InvariantCulture);
    }

    [Fact]
    public async Task A_team_is_created_logged_published_and_listed_in_the_snapshot()
    {
        await using var env = new EnvScope(await StartAsync());
        var team = await CreateTeamAsync(env.Value, "Alpha");

        Assert.Equal("team-leader", team.SupervisionMode);
        Assert.Null(team.LeaderParticipationId);
        Assert.Null(team.LeaderMissingSince); // a new team never had a leader
        Assert.Equal(1, team.Version);
        Assert.Equal(1, await OutboxAsync(env.Value.Factory, "sar.operations.team-upserted.v1"));
        Assert.Contains((await LogAsync(env.Value)).Items, e => e.Type == "team-created" && e.Refs.Any(r => r.Id == team.TeamId));
        var snapshot = await GetTeamAsync(env.Value, team.TeamId); // FR-315 data: every team is in the snapshot
        Assert.Equal("Alpha", snapshot.Name);
    }

    [Fact]
    public async Task Team_names_are_unique_per_incident_ignoring_case_and_a_repeated_request_id_returns_the_original()
    {
        await using var env = new EnvScope(await StartAsync());
        var requestId = Guid.NewGuid();
        using var first = await env.Value.Ic.PostAsync(Url($"/v1/incidents/{env.Value.Incident}/teams"), Body($$"""{"name":"Alpha","requestId":"{{requestId}}"}"""));
        var created = await ReadAsync<Team>(first);
        using var replay = await env.Value.Ic.PostAsync(Url($"/v1/incidents/{env.Value.Incident}/teams"), Body($$"""{"name":"Other","requestId":"{{requestId}}"}"""));
        Assert.Equal(HttpStatusCode.OK, replay.StatusCode);
        Assert.Equal(created.TeamId, (await ReadAsync<Team>(replay)).TeamId);

        using var duplicate = await env.Value.Ic.PostAsync(Url($"/v1/incidents/{env.Value.Incident}/teams"), Body($$"""{"name":"  aLPHA ","requestId":"{{Guid.NewGuid()}}"}"""));
        Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);
        Assert.Equal("team.name-taken", await ReasonOf(duplicate));

        foreach (var bad in new[] { """{"name":"","requestId":"{0}"}""", $$"""{"name":"{{new string('x', 61)}}","requestId":"{0}"}""" })
        {
            using var response = await env.Value.Ic.PostAsync(Url($"/v1/incidents/{env.Value.Incident}/teams"), Body(bad.Replace("{0}", Guid.NewGuid().ToString(), StringComparison.Ordinal)));
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }

        // The same name in another incident is fine.
        using var otherIncident = await env.Value.Ic.PostAsync(Url("/v1/incidents"), Body("""{"name":"Second","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        var second = (await otherIncident.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
        using var elsewhere = await env.Value.Ic.PostAsync(Url($"/v1/incidents/{second.IncidentId}/teams"), Body($$"""{"name":"Alpha","requestId":"{{Guid.NewGuid()}}"}"""));
        Assert.Equal(HttpStatusCode.Created, elsewhere.StatusCode);
    }

    [Fact]
    public async Task A_team_is_renamed_and_its_supervision_mode_changed_with_version_checks()
    {
        await using var env = new EnvScope(await StartAsync());
        var team = await CreateTeamAsync(env.Value);

        using var renamed = await env.Value.Ic.PatchAsync(Url($"/v1/teams/{team.TeamId}"), Body($$"""{"name":"Bravo","supervisionMode":"c2","expectedVersion":{{team.Version}}}"""));
        var updated = await ReadAsync<Team>(renamed, "Team");
        Assert.Equal(("Bravo", "c2", 2L), (updated.Name, updated.SupervisionMode, updated.Version));
        Assert.Contains((await LogAsync(env.Value)).Items, e => e.Type == "team-changed");

        using var stale = await env.Value.Ic.PatchAsync(Url($"/v1/teams/{team.TeamId}"), Body("""{"name":"Charlie","expectedVersion":1}"""));
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode); // FR-709
        using var empty = await env.Value.Ic.PatchAsync(Url($"/v1/teams/{team.TeamId}"), Body("""{"expectedVersion":2}"""));
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);
        using var mode = await env.Value.Ic.PatchAsync(Url($"/v1/teams/{team.TeamId}"), Body("""{"supervisionMode":"robot","expectedVersion":2}"""));
        Assert.Equal(HttpStatusCode.BadRequest, mode.StatusCode);
    }

    [Fact]
    public async Task Only_a_tl_qualified_participation_can_lead_and_replacing_a_leader_needs_the_explicit_flag()
    {
        await using var env = new EnvScope(await StartAsync());
        var team = await CreateTeamAsync(env.Value);
        var trained = await JoinAsync(env.Value, "trained", "Trained");
        var first = await JoinAsync(env.Value, "tl-qualified", "TL one");
        var second = await JoinAsync(env.Value, "tl-qualified", "TL two");

        using var notQualified = await LeaderAsync(env.Value, team, trained.ParticipationId);
        Assert.Equal("team.leader-not-qualified", await ReasonOf(notQualified)); // FR-309 AC 1

        var led = await ReadAsync<Team>(await LeaderAsync(env.Value, team, first.ParticipationId), "Team");
        Assert.Equal(first.ParticipationId, led.LeaderParticipationId);
        Assert.Equal(team.TeamId, (await GetParticipantAsync(env.Value, first.ParticipationId)).TeamId); // a non-member becomes a member (ADR-0024 rule 3)

        using var noReplace = await LeaderAsync(env.Value, led, second.ParticipationId);
        Assert.Equal(HttpStatusCode.Conflict, noReplace.StatusCode);
        Assert.Equal("team.leader-already-appointed", await ReasonOf(noReplace)); // FR-309 AC 2

        var replaced = await ReadAsync<Team>(await LeaderAsync(env.Value, led, second.ParticipationId, replace: true));
        Assert.Equal(second.ParticipationId, replaced.LeaderParticipationId);
        Assert.Equal(team.TeamId, (await GetParticipantAsync(env.Value, first.ParticipationId)).TeamId); // the former leader stays a member
        Assert.Contains((await LogAsync(env.Value)).Items, e => e.Type == "team-leader-appointed" && e.Refs.Count(r => r.Kind == "participation") == 2);
    }

    [Fact]
    public async Task A_leader_of_another_team_cannot_be_appointed_until_moved()
    {
        await using var env = new EnvScope(await StartAsync());
        var alpha = await CreateTeamAsync(env.Value, "Alpha");
        var bravo = await CreateTeamAsync(env.Value, "Bravo");
        var leader = await JoinAsync(env.Value, "tl-qualified");
        await ReadAsync<Team>(await LeaderAsync(env.Value, alpha, leader.ParticipationId));

        using var response = await LeaderAsync(env.Value, bravo, leader.ParticipationId);

        Assert.Equal("team.member-of-other-team", await ReasonOf(response));
    }

    [Fact]
    public async Task An_accepted_invitation_makes_a_member_and_an_awaiting_team_participation_joined()
    {
        await using var env = new EnvScope(await StartAsync());
        var team = await CreateTeamAsync(env.Value);
        var casual = await ApproveAsync(env.Value, await JoinAsync(env.Value, "casual"));
        Assert.Equal("awaiting-team", casual.State);

        var invited = await ReadAsync<Team>(await InviteAsync(env.Value, team, casual.ParticipationId), "Team");
        var invitation = Assert.Single(invited.Invitations); // FR-310 AC 1: the invitee can see it
        Assert.Equal(casual.ParticipationId, invitation.ParticipationId);

        using var answer = await env.Value.Controller.PostAsync(Url($"/v1/team-invitations/{invitation.InvitationId}/response"), Body($$"""{"accept":true,"expectedVersion":{{invited.Version}}}"""));
        var after = await ReadAsync<Team>(answer, "Team");
        Assert.Empty(after.Invitations);
        var member = await GetParticipantAsync(env.Value, casual.ParticipationId);
        Assert.Equal(("joined", team.TeamId), (member.State, member.TeamId)); // FR-310 AC 2
        Assert.Contains((await LogAsync(env.Value)).Items, e => e.Type == "team-invitation-answered");

        // FR-311 AC 1: now a member, the Casual participation can scan, and FR-311 AC 3 holds once it does.
        using var scan = await env.Value.Controller.PostAsync(Url($"/v1/participations/{casual.ParticipationId}/state"), Body($$"""{"targetState":"scanning","expectedVersion":{{member.Version}}}"""));
        Assert.Equal(HttpStatusCode.OK, scan.StatusCode);
        var scanning = await GetParticipantAsync(env.Value, casual.ParticipationId);
        using var out_ = await MoveAsync(env.Value, scanning, null);
        Assert.Equal("participation.casual-must-stay-in-team", await ReasonOf(out_));
        var other = await CreateTeamAsync(env.Value, "Bravo");
        var moved = await ReadAsync<ParticipationModel>(await MoveAsync(env.Value, scanning, other.TeamId));
        Assert.Equal(other.TeamId, moved.TeamId); // only a move to another team is allowed
    }

    [Fact]
    public async Task A_declined_invitation_changes_nothing_but_the_invitation_and_a_duplicate_is_rejected()
    {
        await using var env = new EnvScope(await StartAsync());
        var team = await CreateTeamAsync(env.Value);
        var searcher = await JoinAsync(env.Value);
        var invited = await ReadAsync<Team>(await InviteAsync(env.Value, team, searcher.ParticipationId));

        using var duplicate = await InviteAsync(env.Value, invited, searcher.ParticipationId);
        Assert.Equal("team.invitation-pending", await ReasonOf(duplicate));

        using var decline = await env.Value.Controller.PostAsync(Url($"/v1/team-invitations/{invited.Invitations.Single().InvitationId}/response"), Body($$"""{"accept":false,"expectedVersion":{{invited.Version}}}"""));
        var after = await ReadAsync<Team>(decline);
        Assert.Empty(after.Invitations); // FR-310 AC 3
        Assert.Null((await GetParticipantAsync(env.Value, searcher.ParticipationId)).TeamId);
        using var gone = await env.Value.Controller.PostAsync(Url($"/v1/team-invitations/{invited.Invitations.Single().InvitationId}/response"), Body($$"""{"accept":true,"expectedVersion":{{after.Version}}}"""));
        Assert.Equal("team-invitation.not-found", await ReasonOf(gone));
    }

    [Fact]
    public async Task A_participant_is_a_member_of_at_most_one_team_and_only_approved_participants_are_invited()
    {
        await using var env = new EnvScope(await StartAsync());
        var alpha = await CreateTeamAsync(env.Value, "Alpha");
        var bravo = await CreateTeamAsync(env.Value, "Bravo");
        var member = await JoinAsync(env.Value);
        await ReadAsync<ParticipationModel>(await MoveAsync(env.Value, member, alpha.TeamId));
        var pending = await JoinAsync(env.Value, "casual");

        using var inTeam = await InviteAsync(env.Value, bravo, member.ParticipationId);
        Assert.Equal("team.member-of-other-team", await ReasonOf(inTeam)); // FR-310 AC 4
        using var notApproved = await InviteAsync(env.Value, bravo, pending.ParticipationId);
        Assert.Equal("participation.not-approved", await ReasonOf(notApproved));
        using var unknown = await InviteAsync(env.Value, bravo, Guid.NewGuid());
        Assert.Equal("participation.not-found", await ReasonOf(unknown));
    }

    [Fact]
    public async Task Answering_an_invitation_of_a_simulated_invitee_needs_the_simulation_capability()
    {
        await using var env = new EnvScope(await StartAsync());
        var team = await CreateTeamAsync(env.Value);
        var searcher = await JoinAsync(env.Value);
        var invited = await ReadAsync<Team>(await InviteAsync(env.Value, team, searcher.ParticipationId));

        using var response = await env.Value.Ic.PostAsync(Url($"/v1/team-invitations/{invited.Invitations.Single().InvitationId}/response"), Body($$"""{"accept":true,"expectedVersion":{{invited.Version}}}"""));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode); // the Incident Commander does not answer for a searcher
    }

    // FR-310 AC 1-3: the invited user sees the invitation and answers it; nobody else can.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task The_invited_user_sees_the_invitation_and_answers_it(bool accept)
    {
        await using var env = await FieldAssignmentTests.Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var invitee = await env.UserAsync(["trained"]);
        using var other = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var participation = await env.JoinAsync(invitee);
        await env.JoinAsync(other);
        var team = await env.TeamAsync(leaderParticipation, leaderParticipation);
        using var ic = env.Factory.ClientFor("ic");
        using var snapshot = await ic.GetAsync(Url($"/v1/c2/incidents/{env.Incident}/operations-snapshot"));
        var version = JsonDocument.Parse(await snapshot.Content.ReadAsStringAsync()).RootElement.GetProperty("teams")[0].GetProperty("version").GetInt64();
        (await ic.PostAsync(Url($"/v1/teams/{team}/invitations"), Body($$"""{"participationId":"{{participation}}","expectedVersion":{{version}}}"""))).EnsureSuccessStatusCode();

        async Task<JsonElement> ViewAsync() =>
            JsonDocument.Parse(await invitee.GetStringAsync(Url($"/v1/field/participations/{participation:D}"))).RootElement;

        var invitation = (await ViewAsync()).GetProperty("invitations")[0];
        Assert.Equal("Alpha", invitation.GetProperty("teamName").GetString());
        var answer = $$"""{"accept":{{(accept ? "true" : "false")}},"expectedVersion":{{invitation.GetProperty("teamVersion").GetInt64()}}}""";
        var path = Url($"/v1/team-invitations/{invitation.GetProperty("invitationId").GetGuid()}/response");

        using (var foreign = await other.PostAsync(path, Body(answer)))
        {
            Assert.Equal(HttpStatusCode.Forbidden, foreign.StatusCode);
        }

        using (var response = await invitee.PostAsync(path, Body(answer)))
        {
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        }

        var after = await ViewAsync();
        Assert.False(after.TryGetProperty("invitations", out _));
        Assert.Equal(accept, after.TryGetProperty("team", out _));
    }

    [Fact]
    public async Task Moving_a_participant_is_direct_withdraws_invitations_and_keeps_awaiting_team_rules()
    {
        await using var env = new EnvScope(await StartAsync());
        var alpha = await CreateTeamAsync(env.Value, "Alpha");
        var bravo = await CreateTeamAsync(env.Value, "Bravo");
        var casual = await ApproveAsync(env.Value, await JoinAsync(env.Value, "casual"));
        var invited = await ReadAsync<Team>(await InviteAsync(env.Value, bravo, casual.ParticipationId));
        Assert.Single(invited.Invitations);

        var moved = await ReadAsync<ParticipationModel>(await MoveAsync(env.Value, casual, alpha.TeamId), "Participation");

        Assert.Equal(("joined", alpha.TeamId), (moved.State, moved.TeamId)); // FR-313, awaiting-team becomes joined
        Assert.Empty((await GetTeamAsync(env.Value, bravo.TeamId)).Invitations); // the pending invitation is withdrawn
        Assert.Contains((await LogAsync(env.Value)).Items, e => e.Type == "participation-team-changed");

        var unchanged = await ReadAsync<ParticipationModel>(await MoveAsync(env.Value, moved, alpha.TeamId)); // same team: nothing changes
        Assert.Equal(moved.Version, unchanged.Version);
        using var unknown = await MoveAsync(env.Value, moved, Guid.NewGuid());
        Assert.Equal("team.not-found", await ReasonOf(unknown));
        using var pending = await MoveAsync(env.Value, await JoinAsync(env.Value, "casual"), alpha.TeamId);
        Assert.Equal("participation.not-approved", await ReasonOf(pending));
        using var stale = await env.Value.Ic.PutAsync(Url($"/v1/participations/{casual.ParticipationId}/team"), Body($$"""{"teamId":null,"expectedVersion":1}"""));
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        using var bad = await env.Value.Ic.PutAsync(Url($"/v1/participations/{casual.ParticipationId}/team"), Body($$"""{"teamId":"nope","expectedVersion":{{moved.Version}}}"""));
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
    }

    [Fact]
    public async Task A_member_never_keeps_a_pending_invitation_to_its_own_team()
    {
        await using var env = new EnvScope(await StartAsync());
        var team = await CreateTeamAsync(env.Value);
        var moved = await JoinAsync(env.Value, "trained", "Moved");
        var leader = await JoinAsync(env.Value, "tl-qualified", "Leader");
        var invitedTwice = await ReadAsync<Team>(await InviteAsync(env.Value, team, moved.ParticipationId));
        invitedTwice = await ReadAsync<Team>(await InviteAsync(env.Value, invitedTwice, leader.ParticipationId));
        Assert.Equal(2, invitedTwice.Invitations.Count);

        await ReadAsync<ParticipationModel>(await MoveAsync(env.Value, moved, team.TeamId)); // a direct move into the inviting team
        var afterMove = await GetTeamAsync(env.Value, team.TeamId);
        Assert.Equal(leader.ParticipationId, Assert.Single(afterMove.Invitations).ParticipationId);

        await ReadAsync<Team>(await LeaderAsync(env.Value, afterMove, leader.ParticipationId)); // appointing an invited participation
        Assert.Empty((await GetTeamAsync(env.Value, team.TeamId)).Invitations);
    }

    [Theory]
    [InlineData("moved")]
    [InlineData("released")]
    [InlineData("removed")]
    [InlineData("checked-out")]
    public async Task A_team_without_its_leader_gets_leader_missing_since_until_a_leader_is_appointed(string cause)
    {
        await using var env = new EnvScope(await StartAsync());
        var team = await CreateTeamAsync(env.Value);
        var leader = await JoinAsync(env.Value, "tl-qualified");
        var led = await ReadAsync<Team>(await LeaderAsync(env.Value, team, leader.ParticipationId));
        var member = await GetParticipantAsync(env.Value, leader.ParticipationId);

        switch (cause)
        {
            case "moved":
                await ReadAsync<ParticipationModel>(await MoveAsync(env.Value, member, null));
                break;
            case "released":
            case "removed":
                await ReadAsync<ParticipationModel>(await env.Value.Ic.PostAsync(Url($"/v1/participations/{leader.ParticipationId}/{(cause == "released" ? "release" : "remove")}"), Body($$"""{"expectedVersion":{{member.Version}}}""")));
                break;
            default:
                await ReadAsync<ParticipationModel>(await env.Value.Controller.PostAsync(Url($"/v1/participations/{leader.ParticipationId}/state"), Body($$"""{"targetState":"checked-out","expectedVersion":{{member.Version}}}""")));
                break;
        }

        var leaderless = await GetTeamAsync(env.Value, team.TeamId);
        Assert.Null(leaderless.LeaderParticipationId);
        Assert.NotNull(leaderless.LeaderMissingSince); // FR-314 AC 2
        Assert.Contains((await LogAsync(env.Value)).Items, e => e.Type == "team-leader-missing" && e.Data.GetProperty("cause").GetString() == cause);

        var replacement = await JoinAsync(env.Value, "tl-qualified", "New leader");
        var restored = await ReadAsync<Team>(await LeaderAsync(env.Value, leaderless, replacement.ParticipationId));
        Assert.Null(restored.LeaderMissingSince); // FR-314 AC 4
        Assert.Equal(led.TeamId, restored.TeamId);
    }

    [Fact]
    public async Task A_team_supervised_by_c2_does_not_become_leaderless_and_c2_supervision_clears_the_mark()
    {
        await using var env = new EnvScope(await StartAsync());
        var team = await CreateTeamAsync(env.Value);
        var leader = await JoinAsync(env.Value, "tl-qualified");
        var led = await ReadAsync<Team>(await LeaderAsync(env.Value, team, leader.ParticipationId));

        // Leader leaves: leaderless.
        var member = await GetParticipantAsync(env.Value, leader.ParticipationId);
        await ReadAsync<ParticipationModel>(await env.Value.Ic.PostAsync(Url($"/v1/participations/{leader.ParticipationId}/release"), Body($$"""{"expectedVersion":{{member.Version}}}""")));
        var leaderless = await GetTeamAsync(env.Value, team.TeamId);
        Assert.NotNull(leaderless.LeaderMissingSince);

        // FR-314 AC 3: C2 takes over the supervision.
        using var c2 = await env.Value.Ic.PatchAsync(Url($"/v1/teams/{team.TeamId}"), Body($$"""{"supervisionMode":"c2","expectedVersion":{{leaderless.Version}}}"""));
        var supervised = await ReadAsync<Team>(c2);
        Assert.Null(supervised.LeaderMissingSince);

        // A leader that leaves a C2-supervised team does not mark it.
        var next = await JoinAsync(env.Value, "tl-qualified", "Next");
        var again = await ReadAsync<Team>(await LeaderAsync(env.Value, supervised, next.ParticipationId));
        var nextMember = await GetParticipantAsync(env.Value, next.ParticipationId);
        await ReadAsync<ParticipationModel>(await env.Value.Ic.PostAsync(Url($"/v1/participations/{next.ParticipationId}/remove"), Body($$"""{"expectedVersion":{{nextMember.Version}}}""")));
        var after = await GetTeamAsync(env.Value, team.TeamId);
        Assert.Null(after.LeaderParticipationId);
        Assert.Null(after.LeaderMissingSince);
        Assert.Equal(led.TeamId, again.TeamId);
    }

    [Theory]
    [InlineData("viewer", HttpStatusCode.OK)]
    [InlineData("casual", HttpStatusCode.Forbidden)]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    public async Task Creating_a_team_needs_the_capability(string? principal, HttpStatusCode expected)
    {
        await using var env = new EnvScope(await StartAsync());
        using var client = env.Value.Factory.ClientFor(principal);

        using var response = await client.PostAsync(Url($"/v1/incidents/{env.Value.Incident}/teams"), Body($$"""{"name":"X","requestId":"{{Guid.NewGuid()}}"}"""));

        Assert.Equal(expected == HttpStatusCode.OK ? HttpStatusCode.Created : expected, response.StatusCode);
    }

    [Fact]
    public async Task Unknown_teams_and_incidents_are_not_found_and_a_closed_incident_rejects_changes()
    {
        await using var env = new EnvScope(await StartAsync());
        var team = await CreateTeamAsync(env.Value);
        using var unknownTeam = await env.Value.Ic.PatchAsync(Url($"/v1/teams/{Guid.NewGuid()}"), Body("""{"name":"X","expectedVersion":1}"""));
        Assert.Equal("team.not-found", await ReasonOf(unknownTeam));
        using var unknownIncident = await env.Value.Ic.PostAsync(Url($"/v1/incidents/{Guid.NewGuid()}/teams"), Body($$"""{"name":"X","requestId":"{{Guid.NewGuid()}}"}"""));
        Assert.Equal("incident.not-found", await ReasonOf(unknownIncident));

        using var close = await env.Value.Ic.PostAsync(Url($"/v1/incidents/{env.Value.Incident}/close"), Body($$"""{"outcome":"exercise","expectedVersion":{{env.Value.IncidentVersion}}}"""));
        Assert.Equal(HttpStatusCode.OK, close.StatusCode);
        using var closed = await env.Value.Ic.PatchAsync(Url($"/v1/teams/{team.TeamId}"), Body($$"""{"name":"X","expectedVersion":{{team.Version}}}"""));
        Assert.Equal("incident.not-open", await ReasonOf(closed));
    }

    [Fact]
    public async Task A_rejected_command_leaves_no_event_and_no_log_entry()
    {
        await using var env = new EnvScope(await StartAsync());
        var team = await CreateTeamAsync(env.Value);
        var trained = await JoinAsync(env.Value);
        var events = await OutboxAsync(env.Value.Factory, "sar.operations.team-upserted.v1");
        var logs = (await LogAsync(env.Value)).Items.Count;

        using var rejected = await LeaderAsync(env.Value, team, trained.ParticipationId);

        Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
        Assert.Equal(events, await OutboxAsync(env.Value.Factory, "sar.operations.team-upserted.v1"));
        Assert.Equal(logs, (await LogAsync(env.Value)).Items.Count); // FR-902
    }

    private sealed class EnvScope(Env value) : IAsyncDisposable
    {
        public Env Value { get; } = value;

        public async ValueTask DisposeAsync()
        {
            Value.Ic.Dispose();
            Value.Controller.Dispose();
            await Value.Factory.DisposeAsync();
        }
    }
}
