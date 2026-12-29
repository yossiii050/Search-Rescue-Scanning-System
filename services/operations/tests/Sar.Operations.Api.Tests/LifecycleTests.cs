using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Npgsql;
using Sar.Contracts;
using Sar.Testing;
using ParticipationModel = Sar.Contracts.Participation;
using SubjectModel = Sar.Contracts.Subject;

namespace Sar.Operations.Api.Tests;

/// <summary>S5-08 (#180): end of search, accountability, close (FR-211 subset, FR-212, FR-213, FR-214; OQ-034).</summary>
[Collection("infrastructure")]
public sealed class LifecycleTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static async Task<IncidentSummary> OpenAsync(HttpClient client)
    {
        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative),
            Body("""{"name":"Lifecycle","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        return (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
    }

    private static async Task<IncidentSummary> CurrentAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<IncidentListItem>(new Uri($"/v1/incidents/{id}", UriKind.Relative), Json))!.Incident;

    private static async Task<ParticipationModel> JoinAsync(HttpClient simulator, Guid incident, string name = "Searcher")
    {
        using var response = await simulator.PostAsync(new Uri($"/v1/incidents/{incident}/simulated-participations", UriKind.Relative),
            Body($$"""{"displayName":"{{name}}","requestId":"{{Guid.NewGuid()}}"}"""));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<ParticipationModel>(Json))!;
    }

    private static Task<HttpResponseMessage> EndSearchAsync(HttpClient client, Guid id, long version) =>
        client.PostAsync(new Uri($"/v1/incidents/{id}/end-search", UriKind.Relative), Body($$"""{"expectedVersion":{{version}}}"""));

    private static Task<HttpResponseMessage> CloseAsync(HttpClient client, Guid id, string json) =>
        client.PostAsync(new Uri($"/v1/incidents/{id}/close", UriKind.Relative), Body(json));

    private static async Task<string?> ReasonOf(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    private static async Task<LogPage> LogAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<LogPage>(new Uri($"/v1/incidents/{id}/log?limit=200", UriKind.Relative), Json))!;

    private static async Task<AccountabilityList> AccountabilityAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<AccountabilityList>(new Uri($"/v1/incidents/{id}/accountability", UriKind.Relative), Json))!;

    private static async Task<long> ScalarAsync(OperationsFactory factory, string sql)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        return Convert.ToInt64(await command.ExecuteScalarAsync(), System.Globalization.CultureInfo.InvariantCulture);
    }

    // FR-211 AC 3, 4, 5.
    [Fact]
    public async Task Ending_the_search_demobilizes_rejects_new_joins_keeps_the_participants_and_is_logged()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        using var simulator = factory.ClientFor("controller");
        var incident = await OpenAsync(client);
        var searcher = await JoinAsync(simulator, incident.IncidentId);

        using var response = await EndSearchAsync(client, incident.IncidentId, incident.Version);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var ended = (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
        Assert.Equal(("open", "demobilizing", incident.Version + 1), (ended.State, ended.SubStatus, ended.Version));
        Assert.Equal("search-ended", (await LogAsync(client, incident.IncidentId)).Items[0].Type);

        using var join = await simulator.PostAsync(new Uri($"/v1/incidents/{incident.IncidentId}/simulated-participations", UriKind.Relative), Body($$"""{"displayName":"Late","requestId":"{{Guid.NewGuid()}}"}"""));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, join.StatusCode);
        Assert.Equal("incident.not-accepting-joins", await ReasonOf(join));

        // Telemetry is unaffected: a participation that has not checked out keeps working (FR-211 AC 4). Its version moved by one:
        // the end of the search opened its safety-tracking window (FR-515).
        using var scanning = await simulator.PostAsync(new Uri($"/v1/participations/{searcher.ParticipationId}/state", UriKind.Relative), Body($$"""{"targetState":"scanning","expectedVersion":{{searcher.Version + 1}}}"""));
        Assert.Equal(HttpStatusCode.OK, scanning.StatusCode);
        Assert.Equal(1, await ScalarAsync(factory, "SELECT count(*) FROM incident.outbox WHERE payload LIKE '%\"searchEndedAt\"%'"));
    }

    [Fact]
    public async Task Ending_the_search_twice_stale_or_on_a_closed_incident_is_rejected()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        using var stale = await EndSearchAsync(client, incident.IncidentId, 99);
        (await EndSearchAsync(client, incident.IncidentId, incident.Version)).EnsureSuccessStatusCode();
        using var twice = await EndSearchAsync(client, incident.IncidentId, incident.Version + 1);
        (await CloseAsync(client, incident.IncidentId, $$"""{"outcome":"exercise","expectedVersion":{{incident.Version + 1}}}""")).EnsureSuccessStatusCode();
        using var closed = await EndSearchAsync(client, incident.IncidentId, incident.Version + 2);
        using var missing = await EndSearchAsync(client, Guid.NewGuid(), 1);

        Assert.Equal("concurrency.version-conflict", await ReasonOf(stale));
        Assert.Equal("incident.already-demobilizing", await ReasonOf(twice));
        Assert.Equal("incident.not-open", await ReasonOf(closed));
        Assert.Equal("incident.not-found", await ReasonOf(missing));
    }

    [Theory]
    [InlineData("viewer", HttpStatusCode.Forbidden)]
    [InlineData("casual", HttpStatusCode.Forbidden)]
    [InlineData("controller", HttpStatusCode.OK)]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    public async Task Ending_the_search_needs_the_capability(string? principal, HttpStatusCode expected)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var owner = factory.ClientFor("ic");
        var incident = await OpenAsync(owner);
        using var client = factory.ClientFor(principal);

        using var response = await EndSearchAsync(client, incident.IncidentId, incident.Version);

        Assert.Equal(expected, response.StatusCode);
    }

    // FR-212 AC 1, AC 3 (fields that exist).
    [Fact]
    public async Task Accountability_lists_every_participation_not_in_a_terminal_state()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        using var simulator = factory.ClientFor("controller");
        var incident = await OpenAsync(client);
        var one = await JoinAsync(simulator, incident.IncidentId, "Anna");
        var two = await JoinAsync(simulator, incident.IncidentId, "Boaz");
        var three = await JoinAsync(simulator, incident.IncidentId, "Chen");
        (await simulator.PostAsync(new Uri($"/v1/participations/{two.ParticipationId}/state", UriKind.Relative), Body($$"""{"targetState":"scanning","expectedVersion":1}"""))).EnsureSuccessStatusCode();
        (await simulator.PostAsync(new Uri($"/v1/participations/{three.ParticipationId}/state", UriKind.Relative), Body($$"""{"targetState":"checked-out","expectedVersion":1}"""))).EnsureSuccessStatusCode();

        using var viewer = factory.ClientFor("viewer");
        var list = await AccountabilityAsync(viewer, incident.IncidentId);

        Assert.Equal(["Anna", "Boaz"], list.Items.Select(i => i.DisplayName));
        Assert.Equal(["joined", "scanning"], list.Items.Select(i => i.State));
        Assert.All(list.Items, i => Assert.True(i.IsSimulated));
        Assert.All(list.Items, i => Assert.Null(i.Phone)); // simulated participations have no phone (D2)
        Assert.Equal(one.ParticipationId, list.Items[0].ParticipationId);
    }

    [Fact]
    public async Task Accountability_needs_its_capability_and_an_existing_incident()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        using var casual = factory.ClientFor("casual");

        using var denied = await casual.GetAsync(new Uri($"/v1/incidents/{incident.IncidentId}/accountability", UriKind.Relative));
        using var missing = await client.GetAsync(new Uri($"/v1/incidents/{Guid.NewGuid()}/accountability", UriKind.Relative));

        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        Assert.Equal("incident.not-found", await ReasonOf(missing));
    }

    // FR-213 AC 1.
    [Fact]
    public async Task Closing_with_unaccounted_participants_is_rejected_and_lists_them()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        using var simulator = factory.ClientFor("controller");
        var incident = await OpenAsync(client);
        var one = await JoinAsync(simulator, incident.IncidentId, "Anna");
        await JoinAsync(simulator, incident.IncidentId, "Boaz");

        using var response = await CloseAsync(client, incident.IncidentId, $$"""{"outcome":"exercise","expectedVersion":{{incident.Version}}}""");

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal("incident.accountability-not-empty", await ReasonOf(response));
        var unaccounted = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("data").GetProperty("unaccounted");
        Assert.Equal(["Anna", "Boaz"], unaccounted.EnumerateArray().Select(u => u.GetProperty("displayName").GetString()!).Order());
        Assert.Contains(unaccounted.EnumerateArray(), u => u.GetProperty("participationId").GetGuid() == one.ParticipationId);
        var current = await CurrentAsync(client, incident.IncidentId);
        Assert.Equal(("open", incident.Version), (current.State, current.Version)); // nothing changed
    }

    // FR-213 AC 2, 3; FR-214 AC 1 (participations).
    [Fact]
    public async Task Closing_with_an_override_ends_every_participation_and_logs_the_reason_and_the_unaccounted_list()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        using var simulator = factory.ClientFor("controller");
        var incident = await OpenAsync(client);
        var anna = await JoinAsync(simulator, incident.IncidentId, "Anna");
        var boaz = await JoinAsync(simulator, incident.IncidentId, "Boaz");
        (await simulator.PostAsync(new Uri($"/v1/participations/{boaz.ParticipationId}/state", UriKind.Relative), Body("""{"targetState":"scanning","expectedVersion":1}"""))).EnsureSuccessStatusCode();

        using var response = await CloseAsync(client, incident.IncidentId,
            $$"""{"outcome":"stopped-without-finding","outcomeText":"Weather","override":{"reason":"Devices lost power"},"expectedVersion":{{incident.Version}}}""");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var closed = (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
        Assert.Equal(("closed", null, incident.Version + 1), (closed.State, closed.SubStatus, closed.Version));
        var item = (await client.GetFromJsonAsync<IncidentListItem>(new Uri($"/v1/incidents/{incident.IncidentId}", UriKind.Relative), Json))!;
        Assert.Equal("stopped-without-finding", item.Outcome);
        Assert.NotNull(item.ClosedAt);
        Assert.Equal(0, item.ActiveParticipantCount);
        Assert.Empty((await AccountabilityAsync(client, incident.IncidentId)).Items);

        // Every participation ends with endReason incident-closed and endedAt = closedAt (FR-214); an open collection window is closed.
        Assert.Equal(2, await ScalarAsync(factory, $"SELECT count(*) FROM participation.participations WHERE state = 'checked-out' AND end_reason = 'incident-closed' AND ended_at = (SELECT closed_at FROM incident.incidents WHERE id = '{incident.IncidentId}')"));
        Assert.Equal(0, await ScalarAsync(factory, "SELECT count(*) FROM participation.participations WHERE collection_windows::text LIKE '%\"from\"%' AND collection_windows::text NOT LIKE '%\"to\"%'"));
        Assert.Equal(1, await ScalarAsync(factory, "SELECT count(*) FROM incident.outbox WHERE payload LIKE '%\"closedAt\"%' AND payload LIKE '%stopped-without-finding%'"));
        Assert.Equal(2, await ScalarAsync(factory, "SELECT count(*) FROM participation.outbox WHERE payload LIKE '%incident-closed%'"));

        var entries = (await LogAsync(client, incident.IncidentId)).Items;
        var closedEntry = entries.Single(e => e.Type == "incident-closed");
        Assert.Equal("Weather", closedEntry.Data.GetProperty("outcomeText").GetString());
        var overridden = entries.Single(e => e.Type == "incident-close-overridden");
        Assert.Equal("Devices lost power", overridden.Data.GetProperty("reason").GetString());
        Assert.Equal(["Anna", "Boaz"], overridden.Data.GetProperty("unaccounted").EnumerateArray().Select(u => u.GetProperty("displayName").GetString()!).Order());
        Assert.Equal(2, overridden.Refs.Count(r => r.Kind == "participation"));
        Assert.Contains(overridden.Refs, r => r.Id == anna.ParticipationId);
        Assert.Equal(2, entries.Count(e => e.Type == "participation-state-changed" && e.Data.TryGetProperty("endReason", out _)));
    }

    [Fact]
    public async Task Closing_without_participants_needs_no_override_and_the_incident_becomes_read_only_everywhere()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        using var subject = await client.PostAsync(new Uri($"/v1/incidents/{incident.IncidentId}/subjects", UriKind.Relative), Body($$"""{"displayLabel":"Unknown","requestId":"{{Guid.NewGuid()}}"}"""));
        var subjectId = (await subject.Content.ReadFromJsonAsync<SubjectModel>(Json))!.SubjectId;
        var point = (await client.GetFromJsonAsync<OperationsSnapshot>(new Uri($"/v1/c2/incidents/{incident.IncidentId}/operations-snapshot", UriKind.Relative), Json))!.ReferencePoints![0];
        var current = await CurrentAsync(client, incident.IncidentId);

        using var closed = await CloseAsync(client, incident.IncidentId, $$"""{"outcome":"false-alarm","expectedVersion":{{current.Version}}}""");

        Assert.Equal(HttpStatusCode.OK, closed.StatusCode);
        var attempts = new Dictionary<string, HttpResponseMessage>
        {
            ["edit"] = await client.SendAsync(new HttpRequestMessage(HttpMethod.Patch, new Uri($"/v1/incidents/{incident.IncidentId}", UriKind.Relative)) { Content = Body($$"""{"name":"x","expectedVersion":{{current.Version + 1}}}""") }),
            ["search-area"] = await client.PutAsync(new Uri($"/v1/incidents/{incident.IncidentId}/search-area", UriKind.Relative), Body($$"""{"shape":{"type":"circle","radiusM":900},"expectedVersion":{{current.Version + 1}}}""")),
            ["coverage-settings"] = await client.PutAsync(new Uri($"/v1/incidents/{incident.IncidentId}/coverage-settings", UriKind.Relative), Body($$"""{"settings":{"sweepWidthM":30},"expectedVersion":{{current.Version + 1}}}""")),
            ["reference-point"] = await client.PostAsync(new Uri($"/v1/incidents/{incident.IncidentId}/reference-points", UriKind.Relative), Body($$"""{"type":"pls","location":{"lat":1,"lon":1},"requestId":"{{Guid.NewGuid()}}"}""")),
            ["move-point"] = await client.SendAsync(new HttpRequestMessage(HttpMethod.Patch, new Uri($"/v1/reference-points/{point.ReferencePointId}", UriKind.Relative)) { Content = Body("""{"source":"x","expectedVersion":1}""") }),
            ["subject"] = await client.PostAsync(new Uri($"/v1/incidents/{incident.IncidentId}/subjects", UriKind.Relative), Body($$"""{"displayLabel":"Late","requestId":"{{Guid.NewGuid()}}"}""")),
            ["resolve"] = await client.PostAsync(new Uri($"/v1/subjects/{subjectId}/resolve", UriKind.Relative), Body("""{"outcome":"found-alive","expectedVersion":1}""")),
            ["join"] = await factory.ClientFor("controller").PostAsync(new Uri($"/v1/incidents/{incident.IncidentId}/simulated-participations", UriKind.Relative), Body($$"""{"displayName":"Late","requestId":"{{Guid.NewGuid()}}"}""")),
            ["log"] = await client.PostAsync(new Uri($"/v1/incidents/{incident.IncidentId}/log", UriKind.Relative), Body($$"""{"text":"late","requestId":"{{Guid.NewGuid()}}"}""")),
            ["end-search"] = await EndSearchAsync(client, incident.IncidentId, current.Version + 1),
            ["close"] = await CloseAsync(client, incident.IncidentId, $$"""{"outcome":"exercise","expectedVersion":{{current.Version + 1}}}"""),
        };
        foreach (var (name, response) in attempts)
        {
            Assert.True(response.StatusCode == HttpStatusCode.UnprocessableEntity, $"{name}: {response.StatusCode}");
            Assert.Equal("incident.not-open", await ReasonOf(response));
            response.Dispose();
        }

        // Reading stays possible (FR-1011).
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync(new Uri($"/v1/incidents/{incident.IncidentId}/log", UriKind.Relative))).StatusCode);
    }

    [Fact]
    public async Task A_participation_of_a_closed_incident_cannot_change_state()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        using var simulator = factory.ClientFor("controller");
        var incident = await OpenAsync(client);
        var searcher = await JoinAsync(simulator, incident.IncidentId);
        (await CloseAsync(client, incident.IncidentId, $$"""{"outcome":"exercise","override":{"reason":"Exercise over"},"expectedVersion":{{incident.Version}}}""")).EnsureSuccessStatusCode();

        using var response = await simulator.PostAsync(new Uri($"/v1/participations/{searcher.ParticipationId}/state", UriKind.Relative), Body("""{"targetState":"scanning","expectedVersion":2}"""));

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
    }

    [Theory]
    [InlineData("""{"outcome":"vanished","expectedVersion":1}""", 422, "catalog.unknown-code")]
    [InlineData("""{"outcome":"exercise","override":{"reason":""},"expectedVersion":1}""", 400, "request.schema-invalid")]
    [InlineData("""{"outcome":"exercise","override":{},"expectedVersion":1}""", 400, "request.schema-invalid")]
    [InlineData("""{"outcome":"","expectedVersion":1}""", 400, "request.schema-invalid")]
    [InlineData("""{"outcome":"exercise","expectedVersion":99}""", 409, "concurrency.version-conflict")]
    [InlineData("not json", 400, "request.schema-invalid")]
    public async Task An_invalid_close_is_rejected_and_changes_nothing(string body, int status, string reason)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        using var response = await CloseAsync(client, incident.IncidentId, body);

        Assert.Equal(status, (int)response.StatusCode);
        Assert.Equal(reason, await ReasonOf(response));
        Assert.Equal("open", (await CurrentAsync(client, incident.IncidentId)).State);
    }

    // FR-213 AC 2: close and override only for holders, in the incident's mode.
    [Theory]
    [InlineData("viewer", false, HttpStatusCode.Forbidden)]
    [InlineData("casual", false, HttpStatusCode.Forbidden)]
    [InlineData("controller", true, HttpStatusCode.OK)]
    [InlineData("controller", false, HttpStatusCode.OK)]
    public async Task Closing_and_overriding_need_their_capabilities(string principal, bool withOverride, HttpStatusCode expected)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var owner = factory.ClientFor("ic");
        var incident = await OpenAsync(owner);
        using var client = factory.ClientFor(principal);
        var body = withOverride
            ? $$"""{"outcome":"exercise","override":{"reason":"Test"},"expectedVersion":{{incident.Version}}}"""
            : $$"""{"outcome":"exercise","expectedVersion":{{incident.Version}}}""";

        using var response = await CloseAsync(client, incident.IncidentId, body);

        Assert.Equal(expected, response.StatusCode);
    }

    // OQ-034 / FR-901 AC 1.
    [Fact]
    public async Task A_simulated_participation_records_the_actor_of_its_creator_and_its_changes_are_logged()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        using var simulator = factory.ClientFor("controller");
        var incident = await OpenAsync(client);
        var searcher = await JoinAsync(simulator, incident.IncidentId, "Anna");
        (await simulator.PostAsync(new Uri($"/v1/participations/{searcher.ParticipationId}/state", UriKind.Relative), Body("""{"targetState":"scanning","expectedVersion":1}"""))).EnsureSuccessStatusCode();

        Assert.Equal(1, await ScalarAsync(factory, "SELECT count(*) FROM participation.participations WHERE created_by = 'dev:controller' AND changed_by = 'dev:controller'"));
        Assert.Equal(2, await ScalarAsync(factory, "SELECT count(*) FROM participation.outbox WHERE payload LIKE '%\"createdBy\":\"dev:controller\"%'"));
        var entries = (await LogAsync(client, incident.IncidentId)).Items;
        var created = entries.Single(e => e.Type == "participation-created");
        Assert.Equal("dev:controller", created.Actor);
        Assert.Equal("Anna", created.Data.GetProperty("displayName").GetString());
        var changed = entries.Single(e => e.Type == "participation-state-changed");
        Assert.Equal("scanning", changed.Data.GetProperty("changes")[0].GetProperty("new").GetString());
        Assert.Equal(searcher.ParticipationId, Assert.Single(changed.Refs).Id);
    }

    [Fact]
    public async Task Two_incidents_close_independently()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        using var simulator = factory.ClientFor("controller");
        var one = await OpenAsync(client);
        var two = await OpenAsync(client);
        await JoinAsync(simulator, two.IncidentId);

        (await CloseAsync(client, one.IncidentId, $$"""{"outcome":"exercise","expectedVersion":{{one.Version}}}""")).EnsureSuccessStatusCode();

        Assert.Equal("closed", (await CurrentAsync(client, one.IncidentId)).State);
        var other = await CurrentAsync(client, two.IncidentId);
        Assert.Equal(("open", two.Version), (other.State, other.Version));
        Assert.Single((await AccountabilityAsync(client, two.IncidentId)).Items);
    }
}
