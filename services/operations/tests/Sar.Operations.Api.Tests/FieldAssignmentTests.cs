using System.Net;
using System.Net.Http.Headers;
using System.Reflection;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Npgsql;
using Sar.Messaging;
using Sar.Operations.Alerts;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

/// <summary>S11-03 (FR-404, ICD-004 section 1.22): a user answers and reports the assignment of their participation or team.</summary>
[Collection("infrastructure")]
public sealed class FieldAssignmentTests(InfrastructureFixture infra)
{
    private const string Area = """{"type":"Polygon","coordinates":[[[34.949,31.009],[34.951,31.009],[34.951,31.011],[34.949,31.011],[34.949,31.009]]]}""";

    [Fact]
    public async Task A_user_accepts_and_reports_their_own_assignment_and_nobody_else_can()
    {
        await using var env = await Env.StartAsync(infra);
        using var owner = await env.UserAsync(["trained"]);
        using var other = await env.UserAsync(["trained"]);
        var participation = await env.JoinAsync(owner);
        await env.JoinAsync(other);
        await env.AssignAsync("participation", participation);

        var offered = await Env.ViewAssignmentAsync(owner, participation);
        Assert.Equal("offered", offered.GetProperty("state").GetString());
        Assert.Equal("participation", offered.GetProperty("assigneeKind").GetString());
        var assignmentId = offered.GetProperty("assignmentId").GetGuid();

        using (var refused = await RespondAsync(other, assignmentId, offered))
        {
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        }

        using (var accepted = await RespondAsync(owner, assignmentId, offered))
        {
            Assert.True(accepted.IsSuccessStatusCode, await accepted.Content.ReadAsStringAsync());
        }

        var current = await Env.ViewAssignmentAsync(owner, participation);
        Assert.Equal("accepted", current.GetProperty("state").GetString());
        using var outcome = await owner.PostAsync($"/v1/assignments/{assignmentId:D}/outcome",
            Json($$"""{"outcome":"completed","expectedVersion":{{current.GetProperty("taskVersion").GetInt64()}}}"""));
        Assert.True(outcome.IsSuccessStatusCode, await outcome.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Only_the_leader_answers_the_team_assignment()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var memberParticipation = await env.JoinAsync(member);
        var team = await env.TeamAsync(leaderParticipation, memberParticipation);
        await env.AssignAsync("team", team);

        var offered = await Env.ViewAssignmentAsync(member, memberParticipation);
        Assert.Equal("team", offered.GetProperty("assigneeKind").GetString());
        var assignmentId = offered.GetProperty("assignmentId").GetGuid();

        using (var refused = await RespondAsync(member, assignmentId, offered))
        {
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        }

        using var accepted = await RespondAsync(leader, assignmentId, offered);
        Assert.True(accepted.IsSuccessStatusCode, await accepted.Content.ReadAsStringAsync());
        Assert.Equal("accepted", (await Env.ViewAssignmentAsync(member, memberParticipation)).GetProperty("state").GetString());
    }

    // FR-1010, FR-214 AC 2: task geometry and instructions leave with the participation, by self check-out and at closure.
    [Theory]
    [InlineData("check-out")]
    [InlineData("close")]
    public async Task A_checked_out_participant_gets_no_team_assignment_or_search_area(string how)
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var memberParticipation = await env.JoinAsync(member);
        var team = await env.TeamAsync(leaderParticipation, memberParticipation);
        await env.AssignAsync("team", team);
        Assert.Equal("offered", (await Env.ViewAssignmentAsync(member, memberParticipation)).GetProperty("state").GetString());

        if (how == "check-out")
        {
            using var left = await member.PostAsync($"/v1/participations/{memberParticipation:D}/state",
                Json($$"""{"targetState":"checked-out","expectedVersion":{{await env.VersionAsync(memberParticipation)}}}"""));
            await ReadAsync(left);
        }
        else
        {
            using var ic = env.Factory.ClientFor("ic");
            using var closed = await ic.PostAsync($"/v1/incidents/{env.Incident:D}/close",
                Json("""{"outcome":"exercise","expectedVersion":1,"override":{"reason":"test"}}"""));
            await ReadAsync(closed);
        }

        using var response = await member.GetAsync($"/v1/field/participations/{memberParticipation:D}");
        var view = await ReadAsync(response);
        Assert.False(view.TryGetProperty("assignment", out _));
        Assert.False(view.TryGetProperty("team", out _));
        Assert.False(view.GetProperty("incident").TryGetProperty("searchArea", out _));
        Assert.False(view.GetProperty("incident").TryGetProperty("subStatus", out _));
    }

    // FR-408: the leader reports for a member with what the roster carries.
    [Fact]
    public async Task The_leader_reports_the_outcome_of_a_members_own_assignment_from_the_roster()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var memberParticipation = await env.JoinAsync(member);
        await env.TeamAsync(leaderParticipation, memberParticipation);
        await env.AssignAsync("participation", memberParticipation);
        var offered = await Env.ViewAssignmentAsync(member, memberParticipation);
        using (var accepted = await RespondAsync(member, offered.GetProperty("assignmentId").GetGuid(), offered))
        {
            Assert.True(accepted.IsSuccessStatusCode, await accepted.Content.ReadAsStringAsync());
        }

        var path = $"/v1/field/participations/{leaderParticipation:D}/roster";
        using var listed = await leader.GetAsync(path);
        var own = (await ReadAsync(listed)).GetProperty("items")[0].GetProperty("assignment");
        using var reported = await leader.PostAsync($"/v1/assignments/{own.GetProperty("assignmentId").GetGuid():D}/outcome",
            Json($$"""{"outcome":"partially-completed","reason":"Flooded","expectedVersion":{{own.GetProperty("taskVersion").GetInt64()}}}"""));

        Assert.True(reported.IsSuccessStatusCode, await reported.Content.ReadAsStringAsync());
        using var after = await leader.GetAsync(path);
        Assert.False((await ReadAsync(after)).GetProperty("items")[0].TryGetProperty("assignment", out _));
    }

    [Fact]
    public async Task A_released_participant_can_no_longer_answer_and_a_rejection_returns_the_task()
    {
        await using var env = await Env.StartAsync(infra);
        using var owner = await env.UserAsync(["trained"]);
        using var other = await env.UserAsync(["trained"]);
        var participation = await env.JoinAsync(owner);
        var second = await env.JoinAsync(other);
        await env.AssignAsync("participation", participation);
        await env.AssignAsync("participation", second);
        var offered = await Env.ViewAssignmentAsync(owner, participation);
        var theirs = await Env.ViewAssignmentAsync(other, second);

        using (var rejected = await other.PostAsync($"/v1/assignments/{theirs.GetProperty("assignmentId").GetGuid():D}/response",
            Json($$"""{"accept":false,"reason":"Too far","expectedVersion":{{theirs.GetProperty("taskVersion").GetInt64()}}}""")))
        {
            var task = await ReadAsync(rejected);
            Assert.Equal("rejected", Assert.Single(task.GetProperty("assignments").EnumerateArray().ToList()).GetProperty("state").GetString());
        }

        await env.ReleaseAsync(participation);
        using var late = await RespondAsync(owner, offered.GetProperty("assignmentId").GetGuid(), offered);
        Assert.Equal(HttpStatusCode.Forbidden, late.StatusCode);
    }

    [Fact]
    public async Task A_team_leader_reports_the_outcome_of_a_members_assignment()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        using var other = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var memberParticipation = await env.JoinAsync(member);
        await env.JoinAsync(other);
        await env.TeamAsync(leaderParticipation, memberParticipation);
        await env.AssignAsync("participation", memberParticipation);
        var offered = await Env.ViewAssignmentAsync(member, memberParticipation);
        var assignmentId = offered.GetProperty("assignmentId").GetGuid();
        using (var accepted = await RespondAsync(member, assignmentId, offered))
        {
            Assert.True(accepted.IsSuccessStatusCode, await accepted.Content.ReadAsStringAsync());
        }

        var current = await Env.ViewAssignmentAsync(member, memberParticipation);
        var body = $$"""{"outcome":"completed","expectedVersion":{{current.GetProperty("taskVersion").GetInt64()}}}""";
        using (var stranger = await other.PostAsync($"/v1/assignments/{assignmentId:D}/outcome", Json(body)))
        {
            Assert.Equal(HttpStatusCode.Forbidden, stranger.StatusCode);
        }

        using var reported = await leader.PostAsync($"/v1/assignments/{assignmentId:D}/outcome", Json(body));
        Assert.True(reported.IsSuccessStatusCode, await reported.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_leader_sees_casual_requests_and_approves_them_into_their_team()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        using var casual = await env.UserAsync([]);
        using var second = await env.UserAsync([]);
        var leaderParticipation = await env.JoinAsync(leader);
        var memberParticipation = await env.JoinAsync(member);
        var team = await env.TeamAsync(leaderParticipation, memberParticipation);
        var request = await env.JoinAsync(casual);
        var rejected = await env.JoinAsync(second);
        var path = $"/v1/field/participations/{leaderParticipation:D}/join-requests";

        // Only the leader's own participation opens the list.
        using (var asMember = await member.GetAsync($"/v1/field/participations/{memberParticipation:D}/join-requests"))
        {
            Assert.Equal(HttpStatusCode.NotFound, asMember.StatusCode);
        }

        using (var foreign = await member.GetAsync(path))
        {
            Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        }

        using var listed = await leader.GetAsync(path);
        var items = (await ReadAsync(listed)).GetProperty("items").EnumerateArray().ToList();
        Assert.Equal([request, rejected], items.Select(i => i.GetProperty("participationId").GetGuid()).ToList());
        var version = items[0].GetProperty("version").GetInt64();

        using (var approved = await leader.PostAsync($"{path}/{request:D}/approve", Json($$"""{"expectedVersion":{{version}}}""")))
        {
            var participation = await ReadAsync(approved);
            Assert.Equal("joined", participation.GetProperty("state").GetString());
            Assert.Equal(team, participation.GetProperty("teamId").GetGuid());
        }

        using (var again = await leader.PostAsync($"{path}/{request:D}/approve", Json($$"""{"expectedVersion":{{version}}}""")))
        {
            Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
        }

        using (var refused = await leader.PostAsync($"{path}/{rejected:D}/reject", Json($$"""{"reason":"Not now","expectedVersion":{{items[1].GetProperty("version").GetInt64()}}}""")))
        {
            Assert.Equal("rejected", (await ReadAsync(refused)).GetProperty("state").GetString());
        }
    }

    [Theory]
    [InlineData("release")]
    [InlineData("remove")]
    public async Task A_leader_who_was_released_or_removed_can_no_longer_act(string how)
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        using var casual = await env.UserAsync([]);
        var leaderParticipation = await env.JoinAsync(leader);
        await env.TeamAsync(leaderParticipation, await env.JoinAsync(member));
        var request = await env.JoinAsync(casual);
        await env.EndAsync(leaderParticipation, how);
        var path = $"/v1/field/participations/{leaderParticipation:D}/join-requests";

        using var listed = await leader.GetAsync(path);
        Assert.Equal(HttpStatusCode.NotFound, listed.StatusCode);
        using var approved = await leader.PostAsync($"{path}/{request:D}/approve", Json("""{"expectedVersion":1}"""));
        Assert.Equal(HttpStatusCode.NotFound, approved.StatusCode);
        using var rejected = await leader.PostAsync($"{path}/{request:D}/reject", Json("""{"expectedVersion":1}"""));
        Assert.Equal(HttpStatusCode.NotFound, rejected.StatusCode);
    }

    [Fact]
    public async Task A_leader_acts_in_their_own_incident_only_and_not_after_being_replaced()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var successor = await env.UserAsync(["tl-qualified"]);
        using var casual = await env.UserAsync([]);
        var leaderParticipation = await env.JoinAsync(leader);
        var successorParticipation = await env.JoinAsync(successor);
        var team = await env.TeamAsync(leaderParticipation, successorParticipation);
        var path = $"/v1/field/participations/{leaderParticipation:D}/join-requests";

        // A request of another incident is not found, even by its own id (FR-112).
        await using var elsewhere = await Env.StartAsync(infra);
        var foreignRequest = await elsewhere.JoinAsync(await elsewhere.UserAsync([]));
        using (var foreign = await leader.PostAsync($"{path}/{foreignRequest:D}/approve", Json("""{"expectedVersion":1}""")))
        {
            Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        }

        using (var foreign = await leader.PostAsync($"{path}/{foreignRequest:D}/reject", Json("""{"expectedVersion":1}""")))
        {
            Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        }

        await env.ReplaceLeaderAsync(team, successorParticipation);
        var request = await env.JoinAsync(casual);
        using var replaced = await leader.PostAsync($"{path}/{request:D}/approve", Json("""{"expectedVersion":1}"""));
        Assert.Equal(HttpStatusCode.NotFound, replaced.StatusCode);
    }

    [Fact]
    public async Task A_leader_invites_a_participant_without_a_team_and_only_the_leader_hears_a_decline()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        using var free = await env.UserAsync(["trained"]);
        using var casual = await env.UserAsync([]);
        var leaderParticipation = await env.JoinAsync(leader);
        var memberParticipation = await env.JoinAsync(member);
        await env.TeamAsync(leaderParticipation, memberParticipation);
        var freeParticipation = await env.JoinAsync(free);
        await env.JoinAsync(casual); // waits for approval, so it cannot be invited
        var listPath = $"/v1/field/participations/{leaderParticipation:D}/invitable-participants";
        var invitePath = $"/v1/field/participations/{leaderParticipation:D}/invitations";

        // Only the leader's own participation opens the list.
        using (var asMember = await member.GetAsync($"/v1/field/participations/{memberParticipation:D}/invitable-participants"))
        {
            Assert.Equal(HttpStatusCode.NotFound, asMember.StatusCode);
        }

        using (var foreign = await member.PostAsync(invitePath, Json($$"""{"participationId":"{{freeParticipation}}","expectedVersion":1}""")))
        {
            Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        }

        using var listed = await leader.GetAsync(listPath);
        var list = await ReadAsync(listed);
        Assert.Equal([freeParticipation], list.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("participationId").GetGuid()).ToList());
        var version = list.GetProperty("teamVersion").GetInt64();

        using (var invited = await leader.PostAsync(invitePath, Json($$"""{"participationId":"{{freeParticipation}}","expectedVersion":{{version}}}""")))
        {
            Assert.Equal(HttpStatusCode.NoContent, invited.StatusCode);
        }

        using (var stale = await leader.PostAsync(invitePath, Json($$"""{"participationId":"{{freeParticipation}}","expectedVersion":{{version}}}""")))
        {
            Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        }

        using var after = await leader.GetAsync(listPath);
        Assert.Empty((await ReadAsync(after)).GetProperty("items").EnumerateArray());

        using var seen = await free.GetAsync($"/v1/field/participations/{freeParticipation:D}");
        var invitation = (await ReadAsync(seen)).GetProperty("invitations")[0];
        using (var declined = await free.PostAsync($"/v1/team-invitations/{invitation.GetProperty("invitationId").GetGuid():D}/response",
            Json($$"""{"accept":false,"expectedVersion":{{invitation.GetProperty("teamVersion").GetInt64()}}}""")))
        {
            Assert.True(declined.IsSuccessStatusCode, await declined.Content.ReadAsStringAsync());
        }

        Assert.Equal(1, await env.NotificationCountAsync(leaderParticipation, "team-invitation-declined"));
    }

    [Fact]
    public async Task A_leader_cannot_invite_outside_the_free_participants_of_the_incident()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        using var otherLeader = await env.UserAsync(["tl-qualified"]);
        using var otherMember = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        await env.TeamAsync(leaderParticipation, await env.JoinAsync(member));
        var otherMemberParticipation = await env.JoinAsync(otherMember);
        await env.TeamAsync(await env.JoinAsync(otherLeader), otherMemberParticipation, "Bravo");
        using var stranger = await env.UserAsync(["trained"]);
        var strangerParticipation = await env.JoinSecondIncidentAsync(stranger);
        var listPath = $"/v1/field/participations/{leaderParticipation:D}/invitable-participants";
        var invitePath = $"/v1/field/participations/{leaderParticipation:D}/invitations";

        // ADR-0028: members of another team are neither listed nor invitable.
        using var listed = await leader.GetAsync(listPath);
        var list = await ReadAsync(listed);
        Assert.Empty(list.GetProperty("items").EnumerateArray());
        var version = list.GetProperty("teamVersion").GetInt64();
        using (var taken = await leader.PostAsync(invitePath, Json($$"""{"participationId":"{{otherMemberParticipation}}","expectedVersion":{{version}}}""")))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, taken.StatusCode);
            Assert.Contains("team.member-of-other-team", await taken.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }

        using (var foreign = await leader.PostAsync(invitePath, Json($$"""{"participationId":"{{strangerParticipation}}","expectedVersion":{{version}}}""")))
        {
            Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        }

        // A leader whose participation ended can do neither.
        await env.EndAsync(leaderParticipation, "release");
        using (var gone = await leader.GetAsync(listPath))
        {
            Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
        }

        using (var gone = await leader.PostAsync(invitePath, Json($$"""{"participationId":"{{otherMemberParticipation}}","expectedVersion":{{version}}}""")))
        {
            Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
        }
    }

    [Fact]
    public async Task A_decline_of_an_invitation_from_C2_is_not_told_to_the_leader()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        using var free = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var team = await env.TeamAsync(leaderParticipation, await env.JoinAsync(member));
        var freeParticipation = await env.JoinAsync(free);
        await env.InviteByC2Async(team, freeParticipation);

        using var seen = await free.GetAsync($"/v1/field/participations/{freeParticipation:D}");
        var invitation = (await ReadAsync(seen)).GetProperty("invitations")[0];
        using var declined = await free.PostAsync($"/v1/team-invitations/{invitation.GetProperty("invitationId").GetGuid():D}/response",
            Json($$"""{"accept":false,"expectedVersion":{{invitation.GetProperty("teamVersion").GetInt64()}}}"""));
        Assert.True(declined.IsSuccessStatusCode, await declined.Content.ReadAsStringAsync());

        Assert.Equal(0, await env.NotificationCountAsync(leaderParticipation, "team-invitation-declined"));
    }

    [Fact]
    public async Task The_roster_shows_the_leaders_members_with_their_newest_position_and_status()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        using var outsider = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var memberParticipation = await env.JoinAsync(member);
        await env.JoinAsync(outsider);
        await env.TeamAsync(leaderParticipation, memberParticipation);
        var path = $"/v1/field/participations/{leaderParticipation:D}/roster";

        using (var asMember = await member.GetAsync($"/v1/field/participations/{memberParticipation:D}/roster"))
        {
            Assert.Equal(HttpStatusCode.NotFound, asMember.StatusCode);
        }

        var now = DateTimeOffset.UtcNow.AddMinutes(-10); // the device clock runs behind the server's
        await env.HeardAsync(memberParticipation, 31.01, now);
        await env.HeardAsync(memberParticipation, 31.99, now.AddMinutes(-5)); // older: it replaces nothing
        await env.StatusAsync(memberParticipation, "no-comms", 7);
        await env.StatusAsync(memberParticipation, "ok", 3); // an older status event changes nothing

        using var listed = await leader.GetAsync(path);
        var item = Assert.Single((await ReadAsync(listed)).GetProperty("items").EnumerateArray().ToList());
        Assert.Equal(memberParticipation, item.GetProperty("participationId").GetGuid());
        Assert.Equal("no-comms", item.GetProperty("commStatus").GetString());
        Assert.Equal(31.01, item.GetProperty("position").GetProperty("lat").GetDouble());
        Assert.False(item.GetProperty("inDistress").GetBoolean());
        Assert.False(item.GetProperty("batteryCritical").GetBoolean()); // no level reported
        Assert.False(item.GetProperty("lowAccuracy").GetBoolean());

        async Task<bool> CriticalOnRosterAsync()
        {
            using var read = await leader.GetAsync(path);
            return (await ReadAsync(read)).GetProperty("items")[0].GetProperty("batteryCritical").GetBoolean();
        }

        await env.BatteryCriticalEventAsync(memberParticipation, now.AddSeconds(1));
        Assert.True(await CriticalOnRosterAsync()); // no report since the event: the open alert decides
        await env.HeardAsync(memberParticipation, 31.01, now.AddSeconds(2));
        Assert.True(await CriticalOnRosterAsync()); // a newer report, but no level was ever reported
        await env.HeardAsync(memberParticipation, 31.01, now.AddSeconds(3), batteryPct: 50, charging: false);
        Assert.False(await CriticalOnRosterAsync()); // recovered: newer than the event on the device's clock, though older than the alert

        // FR-316, FR-307 AC 4: the overlays follow the newest report; charging ends Battery critical (FR-511 AC 3).
        foreach (var (seconds, lowAccuracy, battery, charging, critical) in new (int, bool, int, bool?, bool)[] { (1, true, 5, false, true), (2, false, 5, true, false), (3, false, 5, null, true), (4, false, 80, false, false), (5, false, 10, false, true) })
        {
            await env.HeardAsync(memberParticipation, 31.01, now.AddSeconds(3 + seconds), lowAccuracy, battery, charging);
            using var read = await leader.GetAsync(path);
            var overlays = (await ReadAsync(read)).GetProperty("items")[0];
            Assert.Equal(lowAccuracy, overlays.GetProperty("lowAccuracy").GetBoolean());
            Assert.Equal(critical, overlays.GetProperty("batteryCritical").GetBoolean());
        }

        await env.StatusAsync(memberParticipation, "lost-contact", 9);
        await env.LostContactAsync(memberParticipation);
        using var c2 = await env.SnapshotAsync();
        var lost = (await ReadAsync(c2)).GetProperty("alerts").EnumerateArray().Single(a => a.GetProperty("type").GetString() == "lost-contact");
        Assert.Equal(31.01, lost.GetProperty("position").GetProperty("lat").GetDouble()); // FR-511 AC 2

        await env.SosAsync(memberParticipation);
        using var after = await leader.GetAsync(path);
        Assert.True((await ReadAsync(after)).GetProperty("items")[0].GetProperty("inDistress").GetBoolean()); // FR-808
    }

    // A device clock far ahead at the crossing, then corrected: the recovery still shows on the roster.
    [Fact]
    public async Task A_battery_alert_from_a_clock_far_ahead_gives_way_to_a_later_recovery()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var memberParticipation = await env.JoinAsync(member);
        await env.TeamAsync(leaderParticipation, memberParticipation);

        var now = DateTimeOffset.UtcNow;
        await env.BatteryCriticalEventAsync(memberParticipation, now.AddHours(1));
        await env.HeardAsync(memberParticipation, 31.01, now.AddMinutes(5), batteryPct: 80, charging: false);

        using var read = await leader.GetAsync($"/v1/field/participations/{leaderParticipation:D}/roster");
        Assert.False((await ReadAsync(read)).GetProperty("items")[0].GetProperty("batteryCritical").GetBoolean());
    }

    // OQ-212: the last report was above the level, then the member paused and the battery dropped: no report flows, the alert counts.
    [Fact]
    public async Task A_paused_members_open_battery_alert_counts_on_the_leaders_roster()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var memberParticipation = await env.JoinAsync(member);
        await env.TeamAsync(leaderParticipation, memberParticipation);

        var now = DateTimeOffset.UtcNow;
        await env.HeardAsync(memberParticipation, 31.01, now, batteryPct: 50, charging: false);
        await env.BatteryCriticalEventAsync(memberParticipation, now.AddSeconds(1));

        using var read = await leader.GetAsync($"/v1/field/participations/{leaderParticipation:D}/roster");
        Assert.True((await ReadAsync(read)).GetProperty("items")[0].GetProperty("batteryCritical").GetBoolean());
    }

    [Fact]
    public async Task The_leader_chooses_which_members_work_on_the_teams_task()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var memberParticipation = await env.JoinAsync(member);
        var team = await env.TeamAsync(leaderParticipation, memberParticipation);
        await env.AssignAsync("team", team);
        var offered = await Env.ViewAssignmentAsync(leader, leaderParticipation);
        var assignmentId = offered.GetProperty("assignmentId").GetGuid();
        var path = $"/v1/field/participations/{leaderParticipation:D}/task-distribution";

        Task<HttpResponseMessage> Distribute(HttpClient who, long version, Guid target, bool onTask) =>
            who.PutAsync(path, Json($$"""{"assignmentId":"{{assignmentId}}","participationId":"{{target}}","onTask":{{(onTask ? "true" : "false")}},"expectedVersion":{{version}}}"""));
        using (var early = await Distribute(leader, offered.GetProperty("taskVersion").GetInt64(), memberParticipation, false))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, early.StatusCode); // not accepted yet
        }

        using (var accepted = await RespondAsync(leader, assignmentId, offered))
        {
            await ReadAsync(accepted);
        }

        var version = (await Env.ViewAssignmentAsync(leader, leaderParticipation)).GetProperty("taskVersion").GetInt64();
        using (var byMember = await Distribute(member, version, memberParticipation, false))
        {
            Assert.False(byMember.IsSuccessStatusCode);
        }

        using (var stranger = await Distribute(leader, version, Guid.NewGuid(), false))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, stranger.StatusCode);
        }

        using (var off = await Distribute(leader, version, memberParticipation, false))
        {
            Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        }

        async Task<JsonElement> ViewAsync()
        {
            using var response = await member.GetAsync($"/v1/field/participations/{memberParticipation:D}");
            return await ReadAsync(response);
        }

        var without = await ViewAsync();
        Assert.False(without.TryGetProperty("assignment", out var hidden) && hidden.ValueKind != JsonValueKind.Null);
        Assert.False(without.GetProperty("participation").TryGetProperty("taskId", out var none) && none.ValueKind != JsonValueKind.Null);
        Assert.True((await Env.ViewAssignmentAsync(leader, leaderParticipation)).GetProperty("state").GetString() == "accepted");

        using (var stale = await Distribute(leader, version, memberParticipation, true))
        {
            Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        }

        var next = (await Env.ViewAssignmentAsync(leader, leaderParticipation)).GetProperty("taskVersion").GetInt64();
        using (var on = await Distribute(leader, next, memberParticipation, true))
        {
            Assert.Equal(HttpStatusCode.NoContent, on.StatusCode);
        }

        Assert.Equal("accepted", (await ViewAsync()).GetProperty("assignment").GetProperty("state").GetString());
    }

    [Fact]
    public async Task Team_changes_and_individual_work_keep_the_distribution_consistent()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var deputy = await env.UserAsync(["tl-qualified"]);
        using var third = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var deputyParticipation = await env.JoinAsync(deputy);
        var thirdParticipation = await env.JoinAsync(third);
        var team = await env.TeamAsync(leaderParticipation, deputyParticipation);
        await env.AssignAsync("team", team);
        var offered = await Env.ViewAssignmentAsync(leader, leaderParticipation);
        var assignmentId = offered.GetProperty("assignmentId").GetGuid();
        var teamTask = offered.GetProperty("taskId").GetGuid();
        using (var accepted = await RespondAsync(leader, assignmentId, offered))
        {
            await ReadAsync(accepted);
        }

        async Task SetAsync(HttpClient who, Guid whose, Guid target, bool onTask)
        {
            var version = (await Env.ViewAssignmentAsync(who, whose)).GetProperty("taskVersion").GetInt64();
            using var response = await who.PutAsync($"/v1/field/participations/{whose:D}/task-distribution",
                Json($$"""{"assignmentId":"{{assignmentId}}","participationId":"{{target}}","onTask":{{(onTask ? "true" : "false")}},"expectedVersion":{{version}}}"""));
            Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        }

        await SetAsync(leader, leaderParticipation, deputyParticipation, false);
        Assert.Null(await env.TaskOfAsync(deputyParticipation));

        // A member who joins afterwards works on the task, and a later choice about another member leaves them on it.
        await env.MoveAsync(thirdParticipation, team);
        Assert.Equal(teamTask, await env.TaskOfAsync(thirdParticipation));

        // A member left off who is appointed leader works on the task again.
        await env.ReplaceLeaderAsync(team, deputyParticipation);
        Assert.Equal(teamTask, await env.TaskOfAsync(deputyParticipation));

        // Individual work interrupts the team's task; its end gives the team's task back.
        await env.AssignAsync("participation", thirdParticipation);
        var own = await Env.ViewAssignmentAsync(third, thirdParticipation);
        using (var acceptedOwn = await RespondAsync(third, own.GetProperty("assignmentId").GetGuid(), own))
        {
            await ReadAsync(acceptedOwn);
        }

        var ownView = await Env.ViewAssignmentAsync(third, thirdParticipation);
        using (var reported = await third.PostAsync($"/v1/assignments/{ownView.GetProperty("assignmentId").GetGuid():D}/outcome",
            Json($$"""{"outcome":"completed","expectedVersion":{{ownView.GetProperty("taskVersion").GetInt64()}}}""")))
        {
            await ReadAsync(reported);
        }

        Assert.Equal(teamTask, await env.TaskOfAsync(thirdParticipation));

        // When the last member on the task moves away, the others work on it again.
        await SetAsync(deputy, deputyParticipation, leaderParticipation, false);
        await SetAsync(deputy, deputyParticipation, thirdParticipation, false);
        await env.MoveAsync(deputyParticipation, null);
        Assert.Equal(teamTask, await env.TaskOfAsync(leaderParticipation));
        Assert.Equal(teamTask, await env.TaskOfAsync(thirdParticipation));
        Assert.Null(await env.TaskOfAsync(deputyParticipation));
    }

    [Theory]
    [InlineData("leader-on-own-work")]
    [InlineData("member-on-own-work")]
    public async Task A_team_left_with_nobody_on_its_task_gets_it_back_when_the_leader_moves_away(string who)
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var leftOff = await env.UserAsync(["trained"]);
        using var busy = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var leftOffParticipation = await env.JoinAsync(leftOff);
        var busyParticipation = await env.JoinAsync(busy);
        var team = await env.TeamAsync(leaderParticipation, leftOffParticipation);
        if (who == "member-on-own-work")
        {
            await env.MoveAsync(busyParticipation, team);
        }

        var teamTask = await LeaveOffAsync(env, team, leader, leaderParticipation, leftOffParticipation);
        var (ownUser, ownParticipation) = who == "leader-on-own-work" ? (leader, leaderParticipation) : (busy, busyParticipation);
        var ownTask = await OwnWorkAsync(env, ownUser, ownParticipation);
        await env.StartScanAsync(leftOff, leftOffParticipation);
        Assert.Equal("accepted", await env.TaskStateAsync(teamTask));

        await env.MoveAsync(leaderParticipation, null);

        Assert.Equal(teamTask, await env.TaskOfAsync(leftOffParticipation)); // ADR-0029 rule 4
        Assert.Equal("in-progress", await env.TaskStateAsync(teamTask)); // FR-407 AC 1
        Assert.Equal(ownTask, await env.TaskOfAsync(ownParticipation)); // rule 6: own work is not replaced
    }

    [Fact]
    public async Task A_member_put_back_while_on_own_work_keeps_it_and_takes_the_teams_task_after()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var leftOff = await env.UserAsync(["trained"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var leftOffParticipation = await env.JoinAsync(leftOff);
        var team = await env.TeamAsync(leaderParticipation, leftOffParticipation);
        var teamTask = await LeaveOffAsync(env, team, leader, leaderParticipation, leftOffParticipation);
        var ownTask = await OwnWorkAsync(env, leftOff, leftOffParticipation);

        await env.MoveAsync(leaderParticipation, null);
        Assert.Equal(ownTask, await env.TaskOfAsync(leftOffParticipation));

        var own = await Env.ViewAssignmentAsync(leftOff, leftOffParticipation);
        using (var reported = await leftOff.PostAsync($"/v1/assignments/{own.GetProperty("assignmentId").GetGuid():D}/outcome",
            Json($$"""{"outcome":"completed","expectedVersion":{{own.GetProperty("taskVersion").GetInt64()}}}""")))
        {
            await ReadAsync(reported);
        }

        Assert.Equal(teamTask, await env.TaskOfAsync(leftOffParticipation));
    }

    /// <summary>Gives the team a task, the leader accepts it and leaves one member off.</summary>
    private static async Task<Guid> LeaveOffAsync(Env env, Guid team, HttpClient leader, Guid leaderParticipation, Guid member)
    {
        await env.AssignAsync("team", team);
        var offered = await Env.ViewAssignmentAsync(leader, leaderParticipation);
        var assignmentId = offered.GetProperty("assignmentId").GetGuid();
        using (var accepted = await RespondAsync(leader, assignmentId, offered))
        {
            await ReadAsync(accepted);
        }

        var version = (await Env.ViewAssignmentAsync(leader, leaderParticipation)).GetProperty("taskVersion").GetInt64();
        using var distributed = await leader.PutAsync($"/v1/field/participations/{leaderParticipation:D}/task-distribution",
            Json($$"""{"assignmentId":"{{assignmentId}}","participationId":"{{member}}","onTask":false,"expectedVersion":{{version}}}"""));
        Assert.Equal(HttpStatusCode.NoContent, distributed.StatusCode);
        return offered.GetProperty("taskId").GetGuid();
    }

    private static async Task<Guid?> OwnWorkAsync(Env env, HttpClient user, Guid participation)
    {
        await env.AssignAsync("participation", participation);
        using var view = await user.GetAsync($"/v1/field/participations/{participation:D}");
        var offered = (await ReadAsync(view)).GetProperty("assignment");
        using (var accepted = await RespondAsync(user, offered.GetProperty("assignmentId").GetGuid(), offered))
        {
            await ReadAsync(accepted);
        }

        return await env.TaskOfAsync(participation);
    }

    [Fact]
    public async Task Individual_work_survives_an_appointment_and_a_suspended_task_is_not_resumed()
    {
        await using var env = await Env.StartAsync(infra);
        using var leader = await env.UserAsync(["tl-qualified"]);
        using var member = await env.UserAsync(["tl-qualified"]);
        var leaderParticipation = await env.JoinAsync(leader);
        var memberParticipation = await env.JoinAsync(member);
        var team = await env.TeamAsync(leaderParticipation, memberParticipation);
        await env.AssignAsync("team", team);
        var offered = await Env.ViewAssignmentAsync(leader, leaderParticipation);
        var teamTask = offered.GetProperty("taskId").GetGuid();
        using (var accepted = await RespondAsync(leader, offered.GetProperty("assignmentId").GetGuid(), offered))
        {
            await ReadAsync(accepted);
        }

        // The same task, also given to the member on their own.
        await env.AssignExistingAsync(teamTask, "participation", memberParticipation);
        var own = await Env.ViewAssignmentAsync(member, memberParticipation);
        Assert.Equal("participation", own.GetProperty("assigneeKind").GetString());
        using (var acceptedOwn = await RespondAsync(member, own.GetProperty("assignmentId").GetGuid(), own))
        {
            await ReadAsync(acceptedOwn);
        }

        // Ending both at once leaves nobody on the suspended task.
        await env.SuspendAsync(teamTask);
        Assert.Null(await env.TaskOfAsync(memberParticipation));
        Assert.Null(await env.TaskOfAsync(leaderParticipation));

        // A member on their own task stays on it when appointed leader of a team that works on another.
        await env.AssignAsync("team", team);
        var next = await Env.ViewAssignmentAsync(leader, leaderParticipation);
        using (var accepted = await RespondAsync(leader, next.GetProperty("assignmentId").GetGuid(), next))
        {
            await ReadAsync(accepted);
        }

        await env.AssignAsync("participation", memberParticipation);
        var solo = await Env.ViewAssignmentAsync(member, memberParticipation);
        using (var acceptedSolo = await RespondAsync(member, solo.GetProperty("assignmentId").GetGuid(), solo))
        {
            await ReadAsync(acceptedSolo);
        }

        await env.ReplaceLeaderAsync(team, memberParticipation);
        Assert.Equal(solo.GetProperty("taskId").GetGuid(), await env.TaskOfAsync(memberParticipation));
    }

    private static Task<HttpResponseMessage> RespondAsync(HttpClient client, Guid assignmentId, JsonElement view) =>
        client.PostAsync($"/v1/assignments/{assignmentId:D}/response",
            Json($$"""{"accept":true,"expectedVersion":{{view.GetProperty("taskVersion").GetInt64()}}}"""));

    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");

    private static async Task<JsonElement> ReadAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, text);
        return JsonDocument.Parse(text).RootElement.Clone();
    }

    internal sealed class Env(TestTokenIssuer tokens, OperationsFactory factory, Guid incident) : IAsyncDisposable
    {
        public OperationsFactory Factory => factory;

        public Guid Incident => incident;

        public static async Task<Env> StartAsync(InfrastructureFixture infra, Dictionary<string, string?>? settings = null)
        {
            var tokens = new TestTokenIssuer();
            var extra = TestTokenIssuer.Settings;
            foreach (var (key, value) in settings ?? [])
            {
                extra[key] = value;
            }

            extra["Sar:Authorization:Development:Enabled"] = "true";
            extra["Sar:Authorization:IdentityConsumer:Durable"] = "assign-" + Guid.NewGuid().ToString("N")[..12];
            var factory = await OperationsFactory.CreateAsync(infra, extra: extra);
            factory.Tokens = tokens;
            using var ic = factory.ClientFor("ic");
            using var response = await ic.PostAsync("/v1/incidents", Json("""{"name":"Field","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
            return new Env(tokens, factory, (await ReadAsync(response)).GetProperty("incidentId").GetGuid());
        }

        public async Task<HttpClient> UserAsync(string[] qualifications)
        {
            var userId = Guid.NewGuid();
            await using var connection = new NpgsqlConnection(factory.ConnectionString);
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand("INSERT INTO identity_users (user_id, version, status, global_roles, qualification_codes, display_name) VALUES (@id, 1, 'active', ARRAY[]::text[], @qualifications, 'Field user')", connection);
            command.Parameters.AddWithValue("id", userId);
            command.Parameters.AddWithValue("qualifications", qualifications);
            await command.ExecuteNonQueryAsync();
            var client = factory.CreateClient();
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(userId));
            return client;
        }

        public async Task<Guid> JoinAsync(HttpClient user)
        {
            using var response = await user.PostAsync($"/v1/incidents/{incident:D}/participations",
                Json($$"""{"requestId":"{{Guid.NewGuid()}}","dataNoticeAcceptedAt":"2026-12-07T12:00:00Z"}"""));
            return (await ReadAsync(response)).GetProperty("participationId").GetGuid();
        }

        /// <summary>A team led by the first participation, with both as members.</summary>
        public async Task<Guid> TeamAsync(Guid leader, Guid member, string name = "Alpha")
        {
            using var ic = factory.ClientFor("ic");
            using var created = await ic.PostAsync($"/v1/incidents/{incident:D}/teams", Json($$"""{"name":"{{name}}","requestId":"{{Guid.NewGuid()}}"}"""));
            var teamId = (await ReadAsync(created)).GetProperty("teamId").GetGuid();
            foreach (var participation in new[] { leader, member })
            {
                using var moved = await ic.PutAsync($"/v1/participations/{participation:D}/team",
                    Json($$"""{"teamId":"{{teamId}}","expectedVersion":{{await VersionAsync(participation)}}}"""));
                await ReadAsync(moved);
            }

            using var snapshot = await ic.GetAsync($"/v1/c2/incidents/{incident:D}/operations-snapshot");
            var version = (await ReadAsync(snapshot)).GetProperty("teams").EnumerateArray()
                .Single(t => t.GetProperty("teamId").GetGuid() == teamId).GetProperty("version").GetInt64();
            using var appointed = await ic.PutAsync($"/v1/teams/{teamId:D}/leader",
                Json($$"""{"participationId":"{{leader}}","replace":false,"expectedVersion":{{version}}}"""));
            await ReadAsync(appointed);
            return teamId;
        }

        public async Task ApproveAsync(Guid participation)
        {
            using var ic = factory.ClientFor("ic");
            using var approved = await ic.PostAsync($"/v1/participations/{participation:D}/approve",
                Json($$"""{"expectedVersion":{{await VersionAsync(participation)}}}"""));
            await ReadAsync(approved);
        }

        public async Task EndAsync(Guid participation, string how)
        {
            using var ic = factory.ClientFor("ic");
            var reason = how == "remove" ? ",\"reason\":\"Left the area\"" : string.Empty;
            using var ended = await ic.PostAsync($"/v1/participations/{participation:D}/{how}",
                Json($$"""{"expectedVersion":{{await VersionAsync(participation)}}{{reason}}}"""));
            await ReadAsync(ended);
        }

        public async Task MoveAsync(Guid participation, Guid? team)
        {
            using var ic = factory.ClientFor("ic");
            var target = team is { } id ? $"\"{id}\"" : "null";
            using var moved = await ic.PutAsync($"/v1/participations/{participation:D}/team",
                Json($$"""{"teamId":{{target}},"expectedVersion":{{await VersionAsync(participation)}}}"""));
            await ReadAsync(moved);
        }

        public async Task<Guid?> TaskOfAsync(Guid participation)
        {
            using var response = await SnapshotAsync();
            var record = (await ReadAsync(response)).GetProperty("participants").EnumerateArray()
                .Single(p => p.GetProperty("participationId").GetGuid() == participation);
            return record.TryGetProperty("taskId", out var task) && task.ValueKind != JsonValueKind.Null ? task.GetGuid() : null;
        }

        public async Task StartScanAsync(HttpClient user, Guid participation)
        {
            using var started = await user.PostAsync($"/v1/participations/{participation:D}/state",
                Json($$"""{"targetState":"scanning","expectedVersion":{{await VersionAsync(participation)}}}"""));
            await ReadAsync(started);
        }

        public async Task<string?> TaskStateAsync(Guid taskId)
        {
            using var response = await SnapshotAsync();
            return (await ReadAsync(response)).GetProperty("tasks").EnumerateArray()
                .Single(t => t.GetProperty("taskId").GetGuid() == taskId).GetProperty("state").GetString();
        }

        public async Task AssignExistingAsync(Guid taskId, string kind, Guid assignee)
        {
            using var ic = factory.ClientFor("ic");
            using var assigned = await ic.PostAsync($"/v1/tasks/{taskId:D}/assignments",
                Json($$"""{"assignee":{"kind":"{{kind}}","id":"{{assignee}}"},"expectedVersion":{{await TaskVersionAsync(taskId)}}}"""));
            await ReadAsync(assigned);
        }

        public async Task SuspendAsync(Guid taskId)
        {
            using var ic = factory.ClientFor("ic");
            using var suspended = await ic.PostAsync($"/v1/tasks/{taskId:D}/suspend",
                Json($$"""{"reason":"Weather","expectedVersion":{{await TaskVersionAsync(taskId)}}}"""));
            await ReadAsync(suspended);
        }

        private async Task<long> TaskVersionAsync(Guid taskId)
        {
            using var response = await SnapshotAsync();
            return (await ReadAsync(response)).GetProperty("tasks").EnumerateArray()
                .Single(t => t.GetProperty("taskId").GetGuid() == taskId).GetProperty("version").GetInt64();
        }

        public async Task ReleaseAsync(Guid participation)
        {
            using var ic = factory.ClientFor("ic");
            using var released = await ic.PostAsync($"/v1/participations/{participation:D}/release",
                Json($$"""{"expectedVersion":{{await VersionAsync(participation)}}}"""));
            await ReadAsync(released);
        }

        public async Task ReplaceLeaderAsync(Guid team, Guid successor)
        {
            using var ic = factory.ClientFor("ic");
            using var snapshot = await ic.GetAsync($"/v1/c2/incidents/{incident:D}/operations-snapshot");
            var version = (await ReadAsync(snapshot)).GetProperty("teams").EnumerateArray()
                .Single(t => t.GetProperty("teamId").GetGuid() == team).GetProperty("version").GetInt64();
            using var appointed = await ic.PutAsync($"/v1/teams/{team:D}/leader",
                Json($$"""{"participationId":"{{successor}}","replace":true,"expectedVersion":{{version}}}"""));
            await ReadAsync(appointed);
        }

        public Task HeardAsync(Guid participation, double lat, DateTimeOffset at, bool lowAccuracy = false, int? batteryPct = null, bool? charging = null) =>
            ConsumeAsync("sar.telemetry.reports-accepted.v1", null, $$"""
                {"participationId":"{{participation}}","sourceId":"s","sourceType":"phone","precisionClass":"standard",
                 "reports":[{"seq":1,"deviceTime":"{{at.UtcDateTime:O}}","receivedAt":"{{at.UtcDateTime:O}}","lat":{{lat.ToString(System.Globalization.CultureInfo.InvariantCulture)}},"lon":34.95,"horizontalAccuracyM":8,"lowAccuracy":{{(lowAccuracy ? "true" : "false")}}{{(charging is { } plugged ? $",\"isCharging\":{(plugged ? "true" : "false")}" : "")}}{{(batteryPct is { } battery ? $",\"batteryPct\":{battery}" : "")}}}]}
                """);

        public Task StatusAsync(Guid participation, string status, long seq) =>
            ConsumeAsync("sar.telemetry.comm-status-changed.v1", seq, $$"""
                {"participationId":"{{participation}}","commStatus":"{{status}}","previousCommStatus":"ok","lastDataReceivedAt":"2026-12-26T10:00:00Z"}
                """);

        public Task LostContactAsync(Guid participation) =>
            ConsumeAsync("sar.telemetry.comm-status-changed.v1", 9, $$"""
                {"participationId":"{{participation}}","commStatus":"lost-contact","previousCommStatus":"no-comms","lastDataReceivedAt":"2026-12-26T10:00:00Z"}
                """, "TelemetryAlertsConsumer");

        public async Task<HttpResponseMessage> SnapshotAsync()
        {
            using var ic = factory.ClientFor("ic");
            return await ic.GetAsync($"/v1/c2/incidents/{incident:D}/operations-snapshot");
        }

        public Task BatteryCriticalEventAsync(Guid participation, DateTimeOffset deviceTime) =>
            ConsumeAsync("sar.telemetry.priority-event-received.v1", null, $$"""
                {"eventId":"{{Guid.NewGuid()}}","participationId":"{{participation}}","sourceId":"s","sourceType":"phone","type":"battery-critical",
                 "deviceTime":"{{deviceTime.UtcDateTime:O}}","receivedAt":"{{DateTimeOffset.UtcNow.UtcDateTime:O}}"}
                """, "TelemetryAlertsConsumer");

        public Task SosAsync(Guid participation) =>
            ConsumeAsync("sar.telemetry.priority-event-received.v1", null, $$"""
                {"eventId":"{{Guid.NewGuid()}}","participationId":"{{participation}}","sourceId":"s","sourceType":"phone","type":"sos",
                 "deviceTime":"{{DateTimeOffset.UtcNow.UtcDateTime:O}}","receivedAt":"{{DateTimeOffset.UtcNow.UtcDateTime:O}}"}
                """, "TelemetryAlertsConsumer");

        private async Task ConsumeAsync(string type, long? seq, string data, string consumerName = "MemberHeardConsumer")
        {
            var consumer = factory.Services.GetServices<IHostedService>().Single(s => s.GetType().Name == consumerName);
            var handle = consumer.GetType().GetMethod("HandleAsync", BindingFlags.Instance | BindingFlags.NonPublic)!;
            var envelope = new EventEnvelope
            {
                Id = Guid.NewGuid(),
                Type = type,
                Source = "telemetry",
                Time = DateTimeOffset.UtcNow,
                IncidentId = incident,
                StreamSeq = seq,
                Data = JsonDocument.Parse(data).RootElement.Clone(),
            };
            await (ValueTask)handle.Invoke(consumer, [envelope, CancellationToken.None])!;
        }

        public async Task AssignAsync(string kind, Guid assignee)
        {
            using var ic = factory.ClientFor("ic");
            using var created = await ic.PostAsync($"/v1/incidents/{incident:D}/tasks",
                Json($$"""{"name":"North grove","type":"area-scan","geometry":{{Area}},"requestId":"{{Guid.NewGuid()}}"}"""));
            var task = await ReadAsync(created);
            using var assigned = await ic.PostAsync($"/v1/tasks/{task.GetProperty("taskId").GetGuid():D}/assignments",
                Json($$"""{"assignee":{"kind":"{{kind}}","id":"{{assignee}}"},"expectedVersion":{{task.GetProperty("version").GetInt64()}}}"""));
            await ReadAsync(assigned);
        }

        public static async Task<JsonElement> ViewAssignmentAsync(HttpClient user, Guid participation)
        {
            using var response = await user.GetAsync($"/v1/field/participations/{participation:D}");
            return (await ReadAsync(response)).GetProperty("assignment");
        }

        public async Task<Guid> JoinSecondIncidentAsync(HttpClient user)
        {
            using var ic = factory.ClientFor("ic");
            using var opened = await ic.PostAsync("/v1/incidents", Json("""{"name":"Second","primaryReferencePoint":{"lat":31.2,"lon":34.8},"mode":"exercise"}"""));
            var second = (await ReadAsync(opened)).GetProperty("incidentId").GetGuid();
            using var joined = await user.PostAsync($"/v1/incidents/{second:D}/participations",
                Json($$"""{"requestId":"{{Guid.NewGuid()}}","dataNoticeAcceptedAt":"2026-12-07T12:00:00Z"}"""));
            return (await ReadAsync(joined)).GetProperty("participationId").GetGuid();
        }

        public async Task InviteByC2Async(Guid team, Guid participation)
        {
            using var ic = factory.ClientFor("ic");
            using var snapshot = await ic.GetAsync($"/v1/c2/incidents/{incident:D}/operations-snapshot");
            var version = (await ReadAsync(snapshot)).GetProperty("teams").EnumerateArray()
                .Single(t => t.GetProperty("teamId").GetGuid() == team).GetProperty("version").GetInt64();
            using var invited = await ic.PostAsync($"/v1/teams/{team:D}/invitations",
                Json($$"""{"participationId":"{{participation}}","expectedVersion":{{version}}}"""));
            await ReadAsync(invited);
        }

        /// <summary>The field notifications of one code queued for a participation.</summary>
        public async Task<int> NotificationCountAsync(Guid participation, string code)
        {
            await using var scope = factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AlertsDbContext>();
            var messages = await db.DownlinkMessages.AsNoTracking()
                .Where(m => m.ParticipationId == participation && m.Type == "field-notification")
                .Select(m => m.MessageJson).ToListAsync();
            return messages.Count(json => json.Contains($"\"code\":\"{code}\"", StringComparison.Ordinal) || json.Contains($"\"code\": \"{code}\"", StringComparison.Ordinal));
        }

        public async Task<long> VersionAsync(Guid participation)
        {
            using var ic = factory.ClientFor("ic");
            using var snapshot = await ic.GetAsync($"/v1/c2/incidents/{incident:D}/operations-snapshot");
            return (await ReadAsync(snapshot)).GetProperty("participants").EnumerateArray()
                .Single(p => p.GetProperty("participationId").GetGuid() == participation).GetProperty("version").GetInt64();
        }

        public async ValueTask DisposeAsync()
        {
            tokens.Dispose();
            await factory.DisposeAsync();
        }
    }
}
