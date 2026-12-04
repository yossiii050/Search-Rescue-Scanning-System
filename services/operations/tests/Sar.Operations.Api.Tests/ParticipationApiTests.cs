using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Npgsql;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

/// <summary>S2-09: simulated participations, state transitions, optimistic concurrency, events, and the snapshot.</summary>
[Collection("infrastructure")]
public sealed class ParticipationApiTests(InfrastructureFixture infra)
{
    private static StringContent Json(string text) => new(text, Encoding.UTF8, "application/json");

    private static Uri Url(string path) => new(path, UriKind.Relative);

    private static async Task<OperationsFactory> StartAsync(InfrastructureFixture infra, bool allowReal = false)
    {
        var extra = new Dictionary<string, string?>
        {
            // A principal that holds simulation.manage without the Exercise-only restriction, to prove the 422 rule behind the 403 scope rule.
            ["Sar:Authorization:Bundles:sim-admin:0:Capability"] = "simulation.manage",
            ["Sar:Authorization:Development:Principals:simadmin:0"] = "sim-admin",
        };
        if (allowReal)
        {
            extra["Sar:Operations:Incident:AllowedModes:0"] = "exercise";
            extra["Sar:Operations:Incident:AllowedModes:1"] = "real";
        }

        return await OperationsFactory.CreateAsync(infra, extra: extra);
    }

    private static async Task<Guid> OpenIncidentAsync(OperationsFactory factory, string? mode = null)
    {
        using var client = factory.ClientFor("ic");
        var body = $$"""{"name":"Exercise","primaryReferencePoint":{"lat":31.01,"lon":34.95}{{(mode is null ? string.Empty : $",\"mode\":\"{mode}\"")}}}""";
        using var response = await client.PostAsync(Url("/v1/incidents"), Json(body));
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("incidentId").GetGuid();
    }

    private static async Task<JsonElement> CreateAsync(HttpClient client, Guid incident, string name = "Searcher 01", Guid? requestId = null)
    {
        using var response = await client.PostAsync(
            Url($"/v1/incidents/{incident:D}/simulated-participations"),
            Json($$"""{"displayName":"{{name}}","requestId":"{{requestId ?? Guid.NewGuid()}}"}"""));
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task<HttpResponseMessage> ChangeAsync(HttpClient client, Guid participation, string target, long expectedVersion) =>
        await client.PostAsync(Url($"/v1/participations/{participation:D}/state"), Json($$"""{"targetState":"{{target}}","expectedVersion":{{expectedVersion}}}"""));

    private static async Task<string?> ReasonOf(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    /// <summary>The events of the Participation module, read from its outbox (they are there whether or not NATS has them yet).</summary>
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
    public async Task Controller_creates_a_trained_simulated_participation_in_an_exercise_incident()
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var controller = factory.ClientFor("controller");
        var requestId = Guid.NewGuid();

        using var response = await controller.PostAsync(Url($"/v1/incidents/{incident:D}/simulated-participations"), Json($$"""{"displayName":"Searcher 01","requestId":"{{requestId}}"}"""));
        var text = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var contract = ContractSchemas.Validate("operations", "Participation", text);
        Assert.True(contract.IsValid, string.Join("; ", contract.Errors));
        var body = JsonDocument.Parse(text).RootElement;
        Assert.Equal("joined", body.GetProperty("state").GetString());
        Assert.Equal("trained", body.GetProperty("trustLevel").GetString()); // FR-513 AC 3
        Assert.True(body.GetProperty("isSimulated").GetBoolean()); // FR-513 AC 5
        Assert.Equal(1, body.GetProperty("version").GetInt32());
        Assert.Equal(incident, body.GetProperty("incidentId").GetGuid());
    }

    [Fact]
    public async Task Repeated_request_id_returns_the_original_participation()
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var controller = factory.ClientFor("controller");
        var requestId = Guid.NewGuid();

        var first = await CreateAsync(controller, incident, "Searcher 01", requestId);
        var second = await CreateAsync(controller, incident, "Another name", requestId);
        using var replay = await controller.PostAsync(Url($"/v1/incidents/{incident:D}/simulated-participations"), Json($$"""{"displayName":"x","requestId":"{{requestId}}"}"""));
        Assert.Equal(HttpStatusCode.OK, replay.StatusCode); // the first call answered 201; a replay returns the original with 200

        Assert.Equal(first.GetProperty("participationId").GetGuid(), second.GetProperty("participationId").GetGuid());
        Assert.Equal("Searcher 01", second.GetProperty("displayName").GetString());
        Assert.Single(await EventsAsync(factory));
    }

    [Fact]
    public async Task Creating_a_participation_in_a_real_incident_is_rejected()
    {
        await using var factory = await StartAsync(infra, allowReal: true);
        var real = await OpenIncidentAsync(factory, "real");
        var body = $$"""{"displayName":"Searcher 01","requestId":"{{Guid.NewGuid()}}"}""";

        // The Exercise Controller's grant is Exercise-only (scope E): refused by the capability.
        using var controller = await factory.ClientFor("controller").PostAsync(Url($"/v1/incidents/{real:D}/simulated-participations"), Json(body));
        // A caller without that restriction is refused by the rule itself (FR-513 AC 1).
        using var unrestricted = await factory.ClientFor("simadmin").PostAsync(Url($"/v1/incidents/{real:D}/simulated-participations"), Json(body));

        Assert.Equal(HttpStatusCode.Forbidden, controller.StatusCode);
        Assert.Equal("auth.capability-missing", await ReasonOf(controller));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, unrestricted.StatusCode);
        Assert.Equal("incident.not-exercise", await ReasonOf(unrestricted));
        Assert.Empty(await EventsAsync(factory));
    }

    [Fact]
    public async Task Unknown_incident_missing_capability_and_bad_requests_are_refused_with_reason_codes()
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        var good = $$"""{"displayName":"Searcher 01","requestId":"{{Guid.NewGuid()}}"}""";

        using var unknown = await factory.ClientFor("controller").PostAsync(Url($"/v1/incidents/{Guid.NewGuid():D}/simulated-participations"), Json(good));
        using var casual = await factory.ClientFor("casual").PostAsync(Url($"/v1/incidents/{incident:D}/simulated-participations"), Json(good));
        using var anonymous = await factory.ClientFor(null).PostAsync(Url($"/v1/incidents/{incident:D}/simulated-participations"), Json(good));
        using var noRequestId = await factory.ClientFor("controller").PostAsync(Url($"/v1/incidents/{incident:D}/simulated-participations"), Json("""{"displayName":"x"}"""));
        using var blankName = await factory.ClientFor("controller").PostAsync(Url($"/v1/incidents/{incident:D}/simulated-participations"), Json($$"""{"displayName":"  ","requestId":"{{Guid.NewGuid()}}"}"""));

        Assert.Equal("incident.not-found", await ReasonOf(unknown));
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, casual.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, noRequestId.StatusCode);
        Assert.Equal("request.schema-invalid", await ReasonOf(noRequestId));
        Assert.Equal(HttpStatusCode.BadRequest, blankName.StatusCode);
    }

    [Theory]
    [InlineData("scanning")]
    [InlineData("checked-out")]
    public async Task Allowed_first_transitions_succeed_and_increment_the_version(string target)
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var controller = factory.ClientFor("controller");
        var participation = (await CreateAsync(controller, incident)).GetProperty("participationId").GetGuid();

        using var response = await ChangeAsync(controller, participation, target, 1);
        var text = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(ContractSchemas.Validate("operations", "Participation", text).IsValid);
        var body = JsonDocument.Parse(text).RootElement;
        Assert.Equal(target, body.GetProperty("state").GetString());
        Assert.Equal(2, body.GetProperty("version").GetInt32());
    }

    [Theory]
    [InlineData("joined", "paused")] // not in the table
    [InlineData("joined", "joined")] // same state
    [InlineData("scanning", "scanning")]
    [InlineData("joined", "pending-approval")] // a state this sprint does not produce
    [InlineData("joined", "removed")]
    [InlineData("joined", "no-such-state")]
    public async Task Disallowed_transitions_are_rejected_with_422(string from, string to)
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var controller = factory.ClientFor("controller");
        var participation = (await CreateAsync(controller, incident)).GetProperty("participationId").GetGuid();
        long version = 1;
        if (from == "scanning")
        {
            version = 2;
            (await ChangeAsync(controller, participation, "scanning", 1)).Dispose();
        }

        using var response = await ChangeAsync(controller, participation, to, version);

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal("participation.transition-not-allowed", await ReasonOf(response));
    }

    [Fact]
    public async Task Checked_out_is_terminal_and_the_full_cycle_follows_the_state_model()
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var controller = factory.ClientFor("controller");
        var participation = (await CreateAsync(controller, incident)).GetProperty("participationId").GetGuid();

        long version = 1;
        foreach (var target in new[] { "scanning", "paused", "scanning", "joined", "scanning", "checked-out" })
        {
            using var response = await ChangeAsync(controller, participation, target, version);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            version++;
        }

        foreach (var target in new[] { "scanning", "joined", "paused", "checked-out" })
        {
            using var response = await ChangeAsync(controller, participation, target, version);
            Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode); // FR-307 AC 3
        }
    }

    [Fact]
    public async Task Stale_version_is_rejected_with_409_that_says_what_changed_by_whom_and_when()
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var controller = factory.ClientFor("controller");
        var participation = (await CreateAsync(controller, incident)).GetProperty("participationId").GetGuid();
        (await ChangeAsync(controller, participation, "scanning", 1)).Dispose();

        using var stale = await ChangeAsync(controller, participation, "paused", 1);
        var text = await stale.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode); // ADR-0015
        var problem = JsonDocument.Parse(text).RootElement;
        Assert.Equal("concurrency.version-conflict", problem.GetProperty("reasonCode").GetString());
        var data = problem.GetProperty("data");
        Assert.Equal(2, data.GetProperty("currentVersion").GetInt32());
        Assert.Equal("dev:controller", data.GetProperty("changedBy").GetString());
        Assert.True(ContractSchemas.Validate("operations", "VersionConflictData", data.GetRawText()).IsValid);
        Assert.True(ContractSchemas.Validate("common", "Problem", text).IsValid);
    }

    [Fact]
    public async Task Of_two_concurrent_changes_with_the_same_version_exactly_one_wins()
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var controller = factory.ClientFor("controller");
        var participation = (await CreateAsync(controller, incident)).GetProperty("participationId").GetGuid();

        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(async i =>
        {
            using var response = await ChangeAsync(factory.ClientFor("controller"), participation, i % 2 == 0 ? "scanning" : "checked-out", 1);
            return response.StatusCode;
        }));

        Assert.Equal(1, results.Count(r => r == HttpStatusCode.OK));
        Assert.Equal(5, results.Count(r => r == HttpStatusCode.Conflict));

        // The losers rolled back their sequence numbers and events: incident, creation, and the one change, with no gap (ICD-004 section 3).
        var events = await EventsAsync(factory);
        Assert.Equal([4L, 8L], events.Select(e => e.GetProperty("streamseq").GetInt64())); // 1 to 3: the incident, its primary reference point, its log entry; every participation change takes two (event, log entry); a join also raises its info alert (S7-04, two more)
        using var snapshot = await factory.ClientFor("viewer").GetAsync(Url($"/v1/c2/incidents/{incident:D}/operations-snapshot"));
        Assert.Equal(9, JsonDocument.Parse(await snapshot.Content.ReadAsStringAsync()).RootElement.GetProperty("asOfSeq").GetInt64());
    }

    [Fact]
    public async Task Concurrent_creations_with_the_same_request_id_make_one_participation_and_one_event()
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        var requestId = Guid.NewGuid();

        var ids = await Task.WhenAll(Enumerable.Range(0, 6).Select(async _ =>
            (await CreateAsync(factory.ClientFor("controller"), incident, "Searcher", requestId)).GetProperty("participationId").GetGuid()));

        Assert.Single(ids.Distinct());
        Assert.Single(await EventsAsync(factory));
    }

    [Fact]
    public async Task The_same_request_id_in_another_incident_creates_a_separate_participation()
    {
        await using var factory = await StartAsync(infra);
        var a = await OpenIncidentAsync(factory);
        var b = await OpenIncidentAsync(factory);
        var requestId = Guid.NewGuid();

        var first = await CreateAsync(factory.ClientFor("controller"), a, "Searcher", requestId);
        var second = await CreateAsync(factory.ClientFor("controller"), b, "Searcher", requestId);

        Assert.NotEqual(first.GetProperty("participationId").GetGuid(), second.GetProperty("participationId").GetGuid());
        Assert.Equal(b, second.GetProperty("incidentId").GetGuid());
    }

    [Theory]
    [InlineData("joined")]
    [InlineData("paused")]
    public async Task Checked_out_from_joined_or_paused_closes_nothing_new_and_sets_the_end(string from)
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var controller = factory.ClientFor("controller");
        var participation = (await CreateAsync(controller, incident)).GetProperty("participationId").GetGuid();
        long version = 1;
        if (from == "paused")
        {
            (await ChangeAsync(controller, participation, "scanning", version++)).Dispose();
            (await ChangeAsync(controller, participation, "paused", version++)).Dispose();
        }

        (await ChangeAsync(controller, participation, "checked-out", version)).Dispose();
        var last = (await EventsAsync(factory))[^1].GetProperty("data");

        Assert.Equal("checked-out", last.GetProperty("state").GetString());
        Assert.Equal(from == "paused" ? 1 : 0, last.GetProperty("collectionWindows").GetArrayLength());
        Assert.True(last.TryGetProperty("endedAt", out _));
    }

    [Fact]
    public async Task Leaving_scanning_for_joined_closes_the_window_and_scanning_again_opens_a_new_one()
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var controller = factory.ClientFor("controller");
        var participation = (await CreateAsync(controller, incident)).GetProperty("participationId").GetGuid();
        long version = 1;
        foreach (var target in new[] { "scanning", "joined", "scanning" })
        {
            (await ChangeAsync(controller, participation, target, version++)).Dispose();
        }

        var windows = (await EventsAsync(factory))[^1].GetProperty("data").GetProperty("collectionWindows");

        Assert.Equal(2, windows.GetArrayLength());
        Assert.True(windows[0].TryGetProperty("to", out _));
        Assert.False(windows[1].TryGetProperty("to", out _));
    }

    [Fact]
    public async Task State_change_errors_are_404_403_and_401()
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        var participation = (await CreateAsync(factory.ClientFor("controller"), incident)).GetProperty("participationId").GetGuid();

        using var unknown = await ChangeAsync(factory.ClientFor("controller"), Guid.NewGuid(), "scanning", 1);
        using var casual = await ChangeAsync(factory.ClientFor("casual"), participation, "scanning", 1);
        using var anonymous = await ChangeAsync(factory.ClientFor(null), participation, "scanning", 1);
        using var badBody = await factory.ClientFor("controller").PostAsync(Url($"/v1/participations/{participation:D}/state"), Json("""{"targetState":"scanning"}"""));

        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        Assert.Equal("participation.not-found", await ReasonOf(unknown));
        Assert.Equal(HttpStatusCode.Forbidden, casual.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, badBody.StatusCode);
    }

    [Fact]
    public async Task Events_validate_against_the_bus_contract_carry_consecutive_sequences_and_the_collection_windows()
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory); // incident-updated takes streamseq 1
        using var controller = factory.ClientFor("controller");
        var participation = (await CreateAsync(controller, incident)).GetProperty("participationId").GetGuid();
        long version = 1;
        foreach (var target in new[] { "scanning", "paused", "scanning", "checked-out" })
        {
            (await ChangeAsync(controller, participation, target, version++)).Dispose();
        }

        var events = await EventsAsync(factory);

        Assert.Equal(5, events.Count);
        Assert.Equal([4L, 8, 10, 12, 14], events.Select(e => e.GetProperty("streamseq").GetInt64()));
        foreach (var envelope in events)
        {
            // bus-operations.v1.yaml: the CloudEvents envelope, type and source constants, and the typed data.
            var envelopeContract = ContractSchemas.Validate("events", "EventEnvelope", envelope.GetRawText());
            Assert.True(envelopeContract.IsValid, string.Join("; ", envelopeContract.Errors));
            Assert.Equal("sar.operations.participation-upserted.v1", envelope.GetProperty("type").GetString());
            Assert.Equal("operations", envelope.GetProperty("source").GetString());
            Assert.Equal(incident, envelope.GetProperty("incidentid").GetGuid());
            var data = ContractSchemas.Validate("operations", "ParticipationUpsertedData", envelope.GetProperty("data").GetRawText());
            Assert.True(data.IsValid, string.Join("; ", data.Errors));
        }

        var last = events[^1].GetProperty("data");
        Assert.Equal("checked-out", last.GetProperty("state").GetString());
        Assert.Equal(5, last.GetProperty("version").GetInt32());
        Assert.False(last.TryGetProperty("userId", out _)); // simulated participations have no owner
        var windows = last.GetProperty("collectionWindows");
        Assert.Equal(2, windows.GetArrayLength()); // scanning twice (FR-515)
        Assert.All(windows.EnumerateArray(), w => Assert.True(w.TryGetProperty("to", out _)));
        Assert.Equal(last.GetProperty("stateChangedAt").GetString(), last.GetProperty("endedAt").GetString()); // FR-516

        // After the first scanning event the window is open (no "to"); after pausing it is closed.
        Assert.False(events[1].GetProperty("data").GetProperty("collectionWindows")[0].TryGetProperty("to", out _));
        Assert.True(events[2].GetProperty("data").GetProperty("collectionWindows")[0].TryGetProperty("to", out _));
    }

    [Fact]
    public async Task Snapshot_lists_the_participants_and_its_sequence_covers_every_change()
    {
        await using var factory = await StartAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var controller = factory.ClientFor("controller");
        var first = (await CreateAsync(controller, incident, "Searcher 01")).GetProperty("participationId").GetGuid();
        _ = await CreateAsync(controller, incident, "Searcher 02");
        (await ChangeAsync(controller, first, "scanning", 1)).Dispose();

        using var response = await factory.ClientFor("viewer").GetAsync(Url($"/v1/c2/incidents/{incident:D}/operations-snapshot"));
        var text = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var contract = ContractSchemas.Validate("c2", "OperationsSnapshot", text);
        Assert.True(contract.IsValid, string.Join("; ", contract.Errors));
        var body = JsonDocument.Parse(text).RootElement;
        Assert.Equal(13, body.GetProperty("asOfSeq").GetInt64()); // 3 for the opening, then event + log entry for each of 2 creations and 1 change, and event + log entry of the participant-joined info alert of each creation (S7-04)
        var participants = body.GetProperty("participants").EnumerateArray().ToList();
        Assert.Equal(2, participants.Count);
        Assert.All(participants, p => Assert.True(p.GetProperty("isSimulated").GetBoolean()));
        var scanning = participants.Single(p => p.GetProperty("participationId").GetGuid() == first);
        Assert.Equal("scanning", scanning.GetProperty("state").GetString());
        Assert.Equal(2, scanning.GetProperty("version").GetInt32());
    }

    [Fact]
    public async Task Participations_of_other_incidents_are_not_in_the_snapshot()
    {
        await using var factory = await StartAsync(infra);
        var a = await OpenIncidentAsync(factory);
        var b = await OpenIncidentAsync(factory);
        _ = await CreateAsync(factory.ClientFor("controller"), a);

        using var response = await factory.ClientFor("viewer").GetAsync(Url($"/v1/c2/incidents/{b:D}/operations-snapshot"));
        var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;

        Assert.Equal(0, body.GetProperty("participants").GetArrayLength());
        Assert.Equal(3, body.GetProperty("asOfSeq").GetInt64()); // the incident of this test (incident, primary reference point, log entry)
    }
}
