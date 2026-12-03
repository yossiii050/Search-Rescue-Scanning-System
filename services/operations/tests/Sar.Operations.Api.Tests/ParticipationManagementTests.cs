using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Npgsql;
using Sar.Contracts;
using Sar.Operations.Participation;
using Sar.Testing;
using ParticipationModel = Sar.Contracts.Participation;

namespace Sar.Operations.Api.Tests;

/// <summary>S6-02 (#217): participation management (FR-305, FR-306, FR-307, FR-311, FR-318, FR-319, FR-212, FR-709, FR-902; ICD-004 section 1.14).</summary>
[Collection("infrastructure")]
public sealed class ParticipationManagementTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static Uri Url(string path) => new(path, UriKind.Relative);

    private static async Task<IncidentSummary> OpenAsync(HttpClient client)
    {
        using var response = await client.PostAsync(Url("/v1/incidents"), Body("""{"name":"Mgmt","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        return (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
    }

    private static async Task<ParticipationModel> JoinAsync(HttpClient client, Guid incident, string trust = "trained", string name = "Searcher", string qualifications = "[]")
    {
        using var response = await client.PostAsync(Url($"/v1/incidents/{incident}/simulated-participations"),
            Body($$"""{"displayName":"{{name}}","requestId":"{{Guid.NewGuid()}}","trustLevel":"{{trust}}","qualifications":{{qualifications}}}"""));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<ParticipationModel>(Json))!;
    }

    private static Task<HttpResponseMessage> CommandAsync(HttpClient client, Guid participation, string command, string body) =>
        client.PostAsync(Url($"/v1/participations/{participation}/{command}"), Body(body));

    private static async Task<ParticipationModel> OkAsync(HttpResponseMessage response)
    {
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        var text = await response.Content.ReadAsStringAsync();
        var contract = ContractSchemas.Validate("operations", "Participation", text);
        Assert.True(contract.IsValid, string.Join("; ", contract.Errors));
        return JsonSerializer.Deserialize<ParticipationModel>(text, Json)!;
    }

    private static async Task<string?> ReasonOf(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    private static async Task<LogPage> LogAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<LogPage>(Url($"/v1/incidents/{id}/log?limit=200"), Json))!;

    private static async Task ExecuteAsync(OperationsFactory factory, string sql)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync();
    }

    private static async Task<List<JsonElement>> EventsAsync(OperationsFactory factory)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT payload FROM participation.outbox ORDER BY seq", connection);
        await using var reader = await command.ExecuteReaderAsync();
        var events = new List<JsonElement>();
        while (await reader.ReadAsync())
        {
            events.Add(JsonDocument.Parse(reader.GetString(0)).RootElement.Clone());
        }

        return events;
    }

    [Fact]
    public async Task A_casual_participation_starts_pending_and_others_start_joined_with_their_qualifications()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var controller = factory.ClientFor("controller");
        var incident = (await OpenAsync(factory.ClientFor("ic"))).IncidentId;

        var casual = await JoinAsync(controller, incident, "casual", qualifications: """["medical"]""");
        var trained = await JoinAsync(controller, incident, "trained");
        var leader = await JoinAsync(controller, incident, "tl-qualified");

        Assert.Equal("pending-approval", casual.State); // FR-305 AC 1-2
        Assert.Equal("casual", casual.TrustLevel);
        Assert.Equal(["medical"], casual.Qualifications);
        Assert.Equal("joined", trained.State);
        Assert.Empty(trained.Qualifications!);
        Assert.Equal("joined", leader.State);
        Assert.Equal("tl-qualified", leader.TrustLevel);
    }

    [Theory]
    [InlineData("""{"displayName":"x","requestId":"{0}","trustLevel":"owner"}""")]
    [InlineData("""{"displayName":"x","requestId":"{0}","qualifications":[""]}""")]
    public async Task An_invalid_trust_level_or_qualification_is_rejected(string template)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var controller = factory.ClientFor("controller");
        var incident = (await OpenAsync(factory.ClientFor("ic"))).IncidentId;

        using var response = await controller.PostAsync(Url($"/v1/incidents/{incident}/simulated-participations"), Body(template.Replace("{0}", Guid.NewGuid().ToString(), StringComparison.Ordinal)));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("request.schema-invalid", await ReasonOf(response));
    }

    [Fact]
    public async Task Approval_moves_a_pending_casual_to_awaiting_team_and_is_logged_with_the_actor()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        using var controller = factory.ClientFor("controller");
        var incident = (await OpenAsync(ic)).IncidentId;
        var casual = await JoinAsync(controller, incident, "casual");

        var approved = await OkAsync(await CommandAsync(ic, casual.ParticipationId, "approve", """{"expectedVersion":1}"""));

        Assert.Equal("awaiting-team", approved.State); // FR-305 AC 3
        Assert.Equal(2, approved.Version);
        var entry = (await LogAsync(ic, incident)).Items.Single(e => e.Type == "participation-approved");
        Assert.Equal(casual.ParticipationId, entry.Refs.Single().Id);
        Assert.False(string.IsNullOrEmpty(entry.Actor)); // FR-902
        Assert.Equal("awaiting-team", (await EventsAsync(factory)).Last().GetProperty("data").GetProperty("state").GetString());
    }

    [Fact]
    public async Task Approving_or_rejecting_a_participation_that_is_not_pending_is_rejected()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        var incident = (await OpenAsync(ic)).IncidentId;
        var trained = await JoinAsync(factory.ClientFor("controller"), incident);

        foreach (var command in new[] { "approve", "reject" })
        {
            using var response = await CommandAsync(ic, trained.ParticipationId, command, """{"expectedVersion":1}""");
            Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
            Assert.Equal("participation.not-pending", await ReasonOf(response));
        }
    }

    [Fact]
    public async Task Rejection_ends_the_request_with_the_reason_in_the_log_and_the_participation_is_terminal()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        var incident = (await OpenAsync(ic)).IncidentId;
        var casual = await JoinAsync(factory.ClientFor("controller"), incident, "casual");

        var rejected = await OkAsync(await CommandAsync(ic, casual.ParticipationId, "reject", """{"reason":"Not enough equipment","expectedVersion":1}"""));

        Assert.Equal("rejected", rejected.State); // FR-305 AC 5
        Assert.Equal("rejected", rejected.EndReason);
        var entry = (await LogAsync(ic, incident)).Items.Single(e => e.Type == "participation-rejected");
        Assert.Equal("Not enough equipment", entry.Text);
        var data = (await EventsAsync(factory)).Last().GetProperty("data");
        Assert.True(data.TryGetProperty("endedAt", out _));
        using var again = await CommandAsync(ic, casual.ParticipationId, "release", """{"expectedVersion":2}""");
        Assert.Equal("participation.terminal", await ReasonOf(again));
    }

    [Fact]
    public async Task Every_transition_of_the_state_model_is_allowed_and_every_other_is_rejected()
    {
        // FR-307 AC 1 and 2: the table, checked for every pair of states.
        var allowed = new HashSet<(string, string)>
        {
            ("pending-approval", "awaiting-team"), ("pending-approval", "joined"), ("pending-approval", "rejected"), ("awaiting-team", "joined"),
            ("joined", "scanning"), ("scanning", "joined"), ("scanning", "paused"), ("paused", "scanning"),
        };
        foreach (var from in new[] { "pending-approval", "awaiting-team", "joined", "scanning", "paused" })
        {
            allowed.Add((from, "checked-out"));
            allowed.Add((from, "removed"));
        }

        foreach (var from in ParticipationStates.All)
        {
            foreach (var to in ParticipationStates.All)
            {
                Assert.Equal(allowed.Contains((from, to)), ParticipationStates.CanTransition(from, to));
            }
        }

        await Task.CompletedTask;
    }

    [Fact]
    public async Task The_state_endpoint_does_not_bypass_approval_or_team_membership()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var controller = factory.ClientFor("controller");
        var incident = (await OpenAsync(factory.ClientFor("ic"))).IncidentId;
        var casual = await JoinAsync(controller, incident, "casual");

        foreach (var target in new[] { "joined", "scanning", "removed", "rejected" })
        {
            using var response = await controller.PostAsync(Url($"/v1/participations/{casual.ParticipationId}/state"), Body($$"""{"targetState":"{{target}}","expectedVersion":1}"""));
            Assert.Equal("participation.transition-not-allowed", await ReasonOf(response));
        }
    }

    [Fact]
    public async Task A_casual_participation_without_a_team_cannot_start_scanning()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var controller = factory.ClientFor("controller");
        var incident = (await OpenAsync(factory.ClientFor("ic"))).IncidentId;
        var casual = await JoinAsync(controller, incident, "casual");
        // Awaiting team cannot scan (FR-306 AC 1): the transition is not in the model.
        using var ic = factory.ClientFor("ic");
        await OkAsync(await CommandAsync(ic, casual.ParticipationId, "approve", """{"expectedVersion":1}"""));
        using var awaiting = await controller.PostAsync(Url($"/v1/participations/{casual.ParticipationId}/state"), Body("""{"targetState":"scanning","expectedVersion":2}"""));
        Assert.Equal("participation.transition-not-allowed", await ReasonOf(awaiting));

        // A joined Casual participation with no team (FR-311 AC 1) is stopped by the team rule.
        await ExecuteAsync(factory, $"UPDATE participation.participations SET state = 'joined', team_id = NULL WHERE id = '{casual.ParticipationId}'");
        using var response = await controller.PostAsync(Url($"/v1/participations/{casual.ParticipationId}/state"), Body("""{"targetState":"scanning","expectedVersion":2}"""));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal("participation.team-required", await ReasonOf(response));

        // With a team the same request succeeds.
        await ExecuteAsync(factory, $"UPDATE participation.participations SET team_id = '{Guid.NewGuid()}' WHERE id = '{casual.ParticipationId}'");
        using var allowed = await controller.PostAsync(Url($"/v1/participations/{casual.ParticipationId}/state"), Body("""{"targetState":"scanning","expectedVersion":2}"""));
        Assert.Equal(HttpStatusCode.OK, allowed.StatusCode);
    }

    [Fact]
    public async Task Release_checks_out_with_reason_released_and_logs_the_releasing_actor()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        var incident = (await OpenAsync(ic)).IncidentId;
        var trained = await JoinAsync(factory.ClientFor("controller"), incident);

        var released = await OkAsync(await CommandAsync(ic, trained.ParticipationId, "release", """{"expectedVersion":1}"""));

        Assert.Equal("checked-out", released.State); // FR-318 AC 1
        Assert.Equal("released", released.EndReason);
        var entry = (await LogAsync(ic, incident)).Items.Single(e => e.Type == "participation-released");
        Assert.Equal(trained.ParticipationId, entry.Refs.Single().Id);
        Assert.NotEmpty(entry.Actor); // FR-318 AC 2
        var data = (await EventsAsync(factory)).Last().GetProperty("data");
        Assert.Equal("released", data.GetProperty("endReason").GetString());
        Assert.True(data.TryGetProperty("endedAt", out _));
    }

    [Fact]
    public async Task Removal_ends_the_participation_closes_the_window_and_keeps_it_on_the_accountability_list_until_accounted_for()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        using var controller = factory.ClientFor("controller");
        var incident = (await OpenAsync(ic)).IncidentId;
        var searcher = await JoinAsync(controller, incident);
        using var start = await controller.PostAsync(Url($"/v1/participations/{searcher.ParticipationId}/state"), Body("""{"targetState":"scanning","expectedVersion":1}"""));
        Assert.Equal(HttpStatusCode.OK, start.StatusCode);

        var removed = await OkAsync(await CommandAsync(ic, searcher.ParticipationId, "remove", """{"reason":"Safety","expectedVersion":2}"""));

        Assert.Equal("removed", removed.State);
        Assert.Equal("removed", removed.EndReason);
        var data = (await EventsAsync(factory)).Last().GetProperty("data");
        Assert.True(data.TryGetProperty("endedAt", out var endedAt)); // telemetry rejects reports after endedAt (ICD-004 section 2.3)
        var window = data.GetProperty("collectionWindows").EnumerateArray().Last();
        Assert.Equal(endedAt.GetString(), window.GetProperty("to").GetString()); // FR-319 AC 2: collection stops
        Assert.Equal("Safety", (await LogAsync(ic, incident)).Items.Single(e => e.Type == "participation-removed").Text);

        var list = (await ic.GetFromJsonAsync<AccountabilityList>(Url($"/v1/incidents/{incident}/accountability"), Json))!;
        var item = Assert.Single(list.Items); // FR-212 AC 2
        Assert.Equal("removed", item.State);
        Assert.Equal("removed", item.EndReason);

        // Not accounted for: the incident cannot be closed without an override.
        using var close = await ic.PostAsync(Url($"/v1/incidents/{incident}/close"), Body("""{"outcome":"exercise","expectedVersion":1}"""));
        Assert.Equal(HttpStatusCode.Conflict, close.StatusCode);

        var accounted = await OkAsync(await CommandAsync(ic, searcher.ParticipationId, "accounted-for", """{"note":"Found at the trailhead","expectedVersion":3}"""));
        Assert.Equal("Found at the trailhead", accounted.AccountedFor!.Note);
        Assert.Empty((await ic.GetFromJsonAsync<AccountabilityList>(Url($"/v1/incidents/{incident}/accountability"), Json))!.Items);
        Assert.Equal("Found at the trailhead", (await LogAsync(ic, incident)).Items.Single(e => e.Type == "participation-accounted-for").Text);
        var accountedEvent = (await EventsAsync(factory)).Last().GetProperty("data").GetProperty("accountedFor");
        Assert.False(accountedEvent.TryGetProperty("note", out _)); // the note stays in operations (ICD-004 section 2.3)
        using var closed = await ic.PostAsync(Url($"/v1/incidents/{incident}/close"), Body("""{"outcome":"exercise","expectedVersion":1}"""));
        Assert.Equal(HttpStatusCode.OK, closed.StatusCode);
    }

    [Fact]
    public async Task Accounted_for_needs_a_removed_participation_a_note_and_works_once()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        var incident = (await OpenAsync(ic)).IncidentId;
        var searcher = await JoinAsync(factory.ClientFor("controller"), incident);

        using var notRemoved = await CommandAsync(ic, searcher.ParticipationId, "accounted-for", """{"note":"x","expectedVersion":1}""");
        Assert.Equal("participation.not-removed", await ReasonOf(notRemoved));

        await OkAsync(await CommandAsync(ic, searcher.ParticipationId, "remove", """{"expectedVersion":1}"""));
        using var noNote = await CommandAsync(ic, searcher.ParticipationId, "accounted-for", """{"note":"","expectedVersion":2}""");
        Assert.Equal(HttpStatusCode.BadRequest, noNote.StatusCode);
        await OkAsync(await CommandAsync(ic, searcher.ParticipationId, "accounted-for", """{"note":"ok","expectedVersion":2}"""));
        using var again = await CommandAsync(ic, searcher.ParticipationId, "accounted-for", """{"note":"ok","expectedVersion":3}""");
        Assert.Equal("participation.already-accounted-for", await ReasonOf(again));
    }

    [Theory]
    [InlineData("approve", """{"expectedVersion":9}""")]
    [InlineData("reject", """{"expectedVersion":9}""")]
    [InlineData("release", """{"expectedVersion":9}""")]
    [InlineData("remove", """{"expectedVersion":9}""")]
    [InlineData("accounted-for", """{"note":"n","expectedVersion":9}""")]
    public async Task A_stale_expected_version_is_a_conflict_that_changes_nothing(string command, string body)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        var incident = (await OpenAsync(ic)).IncidentId;
        var casual = await JoinAsync(factory.ClientFor("controller"), incident, "casual");

        using var response = await CommandAsync(ic, casual.ParticipationId, command, body);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode); // FR-709
        Assert.Equal("concurrency.version-conflict", await ReasonOf(response));
        Assert.DoesNotContain((await LogAsync(ic, incident)).Items, e => e.Type.StartsWith("participation-a", StringComparison.Ordinal) && e.Type != "participation-created");
    }

    [Theory]
    [InlineData("casual", HttpStatusCode.Forbidden)]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    [InlineData("ic", HttpStatusCode.OK)]
    [InlineData("viewer", HttpStatusCode.OK)] // the c2-operator bundle holds participants.release
    [InlineData("controller", HttpStatusCode.OK)]
    public async Task Release_needs_its_capability(string? principal, HttpStatusCode expected)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = (await OpenAsync(factory.ClientFor("ic"))).IncidentId;
        var trained = await JoinAsync(factory.ClientFor("controller"), incident);

        using var client = factory.ClientFor(principal);
        using var response = await CommandAsync(client, trained.ParticipationId, "release", """{"expectedVersion":1}""");

        Assert.Equal(expected, response.StatusCode);
    }

    [Fact]
    public async Task Unknown_participations_and_malformed_bodies_are_rejected_and_commands_are_logged_in_the_same_transaction()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        var incident = (await OpenAsync(ic)).IncidentId;
        var trained = await JoinAsync(factory.ClientFor("controller"), incident);

        using var unknown = await CommandAsync(ic, Guid.NewGuid(), "release", """{"expectedVersion":1}""");
        Assert.Equal("participation.not-found", await ReasonOf(unknown));
        using var malformed = await CommandAsync(ic, trained.ParticipationId, "release", "{");
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);

        // FR-902: a command, its event, and its log entry commit together; a rejected command leaves none of them.
        var before = (await LogAsync(ic, incident)).Items.Count;
        var eventsBefore = (await EventsAsync(factory)).Count;
        using var rejected = await CommandAsync(ic, trained.ParticipationId, "approve", """{"expectedVersion":1}""");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, rejected.StatusCode);
        Assert.Equal(before, (await LogAsync(ic, incident)).Items.Count);
        Assert.Equal(eventsBefore, (await EventsAsync(factory)).Count);
        await OkAsync(await CommandAsync(ic, trained.ParticipationId, "release", """{"expectedVersion":1}"""));
        Assert.Equal(before + 2, (await LogAsync(ic, incident)).Items.Count); // the command and the participant-checked-out info alert (S7-04)
        Assert.Equal(eventsBefore + 1, (await EventsAsync(factory)).Count);
    }

    [Fact]
    public async Task Commands_on_a_closed_incident_are_rejected()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        var incident = await OpenAsync(ic);
        var trained = await JoinAsync(factory.ClientFor("controller"), incident.IncidentId);
        using var close = await ic.PostAsync(Url($"/v1/incidents/{incident.IncidentId}/close"), Body($$"""{"outcome":"exercise","override":{"reason":"test"},"expectedVersion":{{incident.Version}}}"""));
        Assert.Equal(HttpStatusCode.OK, close.StatusCode);

        using var response = await CommandAsync(ic, trained.ParticipationId, "remove", """{"expectedVersion":2}""");

        Assert.Equal("incident.not-open", await ReasonOf(response));
    }

    [Fact]
    public async Task The_snapshot_carries_qualifications_end_reason_and_accounted_for()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        var incident = (await OpenAsync(ic)).IncidentId;
        var searcher = await JoinAsync(factory.ClientFor("controller"), incident, qualifications: """["medical"]""");
        await OkAsync(await CommandAsync(ic, searcher.ParticipationId, "remove", """{"expectedVersion":1}"""));
        await OkAsync(await CommandAsync(ic, searcher.ParticipationId, "accounted-for", """{"note":"ok","expectedVersion":2}"""));

        using var response = await ic.GetAsync(Url($"/v1/c2/incidents/{incident}/operations-snapshot"));
        var text = await response.Content.ReadAsStringAsync();
        var contract = ContractSchemas.Validate("c2", "OperationsSnapshot", text);
        Assert.True(contract.IsValid, string.Join("; ", contract.Errors));
        var participant = JsonDocument.Parse(text).RootElement.GetProperty("participants").EnumerateArray().Single();
        Assert.Equal("medical", participant.GetProperty("qualifications")[0].GetString());
        Assert.Equal("removed", participant.GetProperty("endReason").GetString());
        Assert.True(participant.GetProperty("isAccountedFor").GetBoolean());
        Assert.False(participant.TryGetProperty("accountedFor", out _)); // the note is never broadcast
    }
}
