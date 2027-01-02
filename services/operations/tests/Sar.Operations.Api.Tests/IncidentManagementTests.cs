using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Npgsql;
using Sar.Contracts;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

/// <summary>S5-05 (#177): incident details, catalogs, search area, list, and lookup (FR-201 AC 4, FR-203, FR-204, FR-207, FR-215, FR-216).</summary>
[Collection("infrastructure")]
public sealed class IncidentManagementTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static async Task<IncidentSummary> OpenAsync(HttpClient client, string name = "Test", string? extra = null)
    {
        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative),
            Body($$"""{"name":"{{name}}","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"{{extra}}}"""));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
    }

    private static async Task<string?> ReasonOf(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    private static Task<HttpResponseMessage> PatchAsync(HttpClient client, Guid id, string json) =>
        client.SendAsync(new HttpRequestMessage(HttpMethod.Patch, new Uri($"/v1/incidents/{id}", UriKind.Relative)) { Content = Body(json) });

    private static async Task<LogPage> LogAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<LogPage>(new Uri($"/v1/incidents/{id}/log", UriKind.Relative), Json))!;

    // FR-203 AC 1, 2.
    [Fact]
    public async Task A_new_incident_has_a_type_and_sensitivity_with_defaults_and_unknown_codes_are_rejected()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");

        var plain = await OpenAsync(client);
        var typed = await OpenAsync(client, extra: ""","type":"child","sensitivity":"sensitive" """.TrimEnd());
        using var unknown = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative),
            Body("""{"name":"x","primaryReferencePoint":{"lat":31,"lon":34},"mode":"exercise","type":"toddler"}"""));

        Assert.Equal(("other", "standard"), (plain.Type, plain.Sensitivity));
        Assert.Equal(("child", "sensitive"), (typed.Type, typed.Sensitivity));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, unknown.StatusCode);
        Assert.Equal("catalog.unknown-code", await ReasonOf(unknown));
    }

    // FR-203 AC 3: a new type is added by configuration only.
    [Fact]
    public async Task A_type_added_to_the_configuration_is_accepted_and_listed_without_a_code_change()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: new() { ["Sar:Operations:Incident:Catalogs:IncidentTypes:4"] = "flood-victim" });
        using var client = factory.ClientFor("ic");

        var catalogs = (await client.GetFromJsonAsync<Catalogs>(new Uri("/v1/catalogs", UriKind.Relative), Json))!;
        var incident = await OpenAsync(client, extra: ""","type":"flood-victim" """.TrimEnd());

        Assert.Contains("flood-victim", catalogs.IncidentTypes);
        Assert.Contains("child", catalogs.IncidentTypes);
        Assert.Equal("flood-victim", incident.Type);
    }

    [Fact]
    public async Task Catalogs_list_codes_only_with_the_search_area_limits_and_the_log_types()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("viewer");

        var catalogs = (await client.GetFromJsonAsync<Catalogs>(new Uri("/v1/catalogs", UriKind.Relative), Json))!;

        Assert.Equal(["adult", "child", "elderly-dementia", "other"], catalogs.IncidentTypes);
        Assert.Equal(["standard", "sensitive"], catalogs.SensitivityLevels);
        Assert.Contains("pls", catalogs.ReferencePointTypes);
        Assert.Contains("found-alive", catalogs.SubjectOutcomes);
        Assert.Contains("stopped-without-finding", catalogs.IncidentOutcomes);
        Assert.Contains("manual-entry", catalogs.LogEntryTypes);
        Assert.Equal((500, 50, 50000), (catalogs.SearchArea.DefaultRadiusM, catalogs.SearchArea.MinRadiusM, catalogs.SearchArea.MaxRadiusM));
    }

    // FR-201 AC 4.
    [Fact]
    public async Task Opening_an_incident_is_recorded_in_the_event_log_with_the_actor()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");

        var incident = await OpenAsync(client, "Recorded", extra: ""","type":"adult" """.TrimEnd());
        var entry = Assert.Single((await LogAsync(client, incident.IncidentId)).Items);

        Assert.Equal("incident-opened", entry.Type);
        Assert.Equal(1, entry.LogSeq);
        Assert.False(string.IsNullOrEmpty(entry.Actor));
        Assert.Equal("Recorded", entry.Data.GetProperty("name").GetString());
        Assert.Equal("adult", entry.Data.GetProperty("type").GetString());
        Assert.Equal(["incident", "reference-point"], entry.Refs.Select(r => r.Kind)); // the incident and its primary reference point
        Assert.Equal(incident.IncidentId, entry.Refs[0].Id);
    }

    // FR-204 AC 2.
    [Fact]
    public async Task Editing_details_updates_the_incident_and_logs_old_and_new_values()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client, "Before");

        using var response = await PatchAsync(client, incident.IncidentId, $$"""{"name":"After","type":"child","sensitivity":"sensitive","expectedVersion":{{incident.Version}}}""");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var updated = (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
        Assert.Equal(("After", "child", "sensitive", incident.Version + 1), (updated.Name, updated.Type, updated.Sensitivity, updated.Version));
        var entry = (await LogAsync(client, incident.IncidentId)).Items[0];
        Assert.Equal("incident-details-changed", entry.Type);
        var changes = entry.Data.GetProperty("changes").EnumerateArray().ToDictionary(c => c.GetProperty("field").GetString()!);
        Assert.Equal(["name", "sensitivity", "type"], changes.Keys.Order());
        Assert.Equal("Before", changes["name"].GetProperty("old").GetString());
        Assert.Equal("After", changes["name"].GetProperty("new").GetString());
    }

    [Fact]
    public async Task A_change_that_changes_nothing_adds_no_version_and_no_entry()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client, "Same");

        using var response = await PatchAsync(client, incident.IncidentId, $$"""{"name":"Same","expectedVersion":{{incident.Version}}}""");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(incident.Version, (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!.Version);
        Assert.Single((await LogAsync(client, incident.IncidentId)).Items);
    }

    // AC 4: FR-709 AC 2.
    [Fact]
    public async Task A_stale_expected_version_is_a_conflict_that_says_who_changed_it_and_when()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        using var other = factory.ClientFor("viewer");
        var incident = await OpenAsync(client);
        (await PatchAsync(other, incident.IncidentId, $$"""{"name":"First","expectedVersion":{{incident.Version}}}""")).EnsureSuccessStatusCode();

        using var stale = await PatchAsync(client, incident.IncidentId, $$"""{"name":"Second","expectedVersion":{{incident.Version}}}""");

        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal("concurrency.version-conflict", await ReasonOf(stale));
        var data = JsonDocument.Parse(await stale.Content.ReadAsStringAsync()).RootElement.GetProperty("data");
        Assert.Equal(incident.Version + 1, data.GetProperty("currentVersion").GetInt64());
        Assert.False(string.IsNullOrEmpty(data.GetProperty("changedBy").GetString()));
        Assert.True(data.TryGetProperty("changedAt", out _));
    }

    // AC 6: FR-202 AC 2.
    [Theory]
    [InlineData("""{"mode":"real","expectedVersion":1}""")]
    [InlineData("""{"name":"x","mode":"real","expectedVersion":1}""")]
    [InlineData("""{"name":"x","unknown":1,"expectedVersion":1}""")]
    [InlineData("""{"expectedVersion":1}""")]
    [InlineData("""{"name":"x"}""")]
    [InlineData("""{"name":"","expectedVersion":1}""")]
    [InlineData("[]")]
    [InlineData("not json")]
    public async Task The_mode_and_unknown_fields_are_refused_and_an_edit_needs_a_field_and_a_version(string body)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        using var response = await PatchAsync(client, incident.IncidentId, body);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("request.schema-invalid", await ReasonOf(response));
        Assert.Equal("exercise", (await (await client.GetAsync(new Uri($"/v1/incidents/{incident.IncidentId}", UriKind.Relative))).Content.ReadFromJsonAsync<IncidentListItem>(Json))!.Incident.Mode);
    }

    [Fact]
    public async Task An_unknown_catalog_code_and_an_unknown_incident_and_a_closed_incident_are_rejected()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        using var code = await PatchAsync(client, incident.IncidentId, $$"""{"type":"toddler","expectedVersion":{{incident.Version}}}""");
        using var missing = await PatchAsync(client, Guid.NewGuid(), """{"name":"x","expectedVersion":1}""");
        await using (var connection = new NpgsqlConnection(factory.ConnectionString))
        {
            await connection.OpenAsync();
            await using var close = new NpgsqlCommand("UPDATE incident.incidents SET state = 'closed'", connection);
            await close.ExecuteNonQueryAsync();
        }

        using var closed = await PatchAsync(client, incident.IncidentId, $$"""{"name":"x","expectedVersion":{{incident.Version}}}""");

        Assert.Equal("catalog.unknown-code", await ReasonOf(code));
        Assert.Equal(JsonSerializer.Serialize("type"), JsonDocument.Parse(await code.Content.ReadAsStringAsync()).RootElement.GetProperty("data").GetProperty("field").GetRawText());
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal("incident.not-open", await ReasonOf(closed));
    }

    [Theory]
    [InlineData("casual", HttpStatusCode.Forbidden)]
    [InlineData("viewer", HttpStatusCode.OK)]
    [InlineData("controller", HttpStatusCode.OK)]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    public async Task Editing_needs_the_capability(string? principal, HttpStatusCode expected)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var owner = factory.ClientFor("ic");
        var incident = await OpenAsync(owner);
        using var client = factory.ClientFor(principal);

        using var response = await PatchAsync(client, incident.IncidentId, $$"""{"name":"Edited","expectedVersion":{{incident.Version}}}""");

        Assert.Equal(expected, response.StatusCode);
    }

    // FR-207 AC 1, 2.
    [Fact]
    public async Task The_search_area_radius_changes_and_is_logged_and_published()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        using var response = await client.PutAsync(new Uri($"/v1/incidents/{incident.IncidentId}/search-area", UriKind.Relative),
            Body($$"""{"shape":{"type":"circle","radiusM":1500},"expectedVersion":{{incident.Version}}}"""));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var updated = (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
        Assert.Equal(1500, updated.SearchAreaShape.RadiusM);
        Assert.Equal(incident.Version + 1, updated.Version);
        var entry = (await LogAsync(client, incident.IncidentId)).Items[0];
        Assert.Equal("search-area-changed", entry.Type);
        var change = entry.Data.GetProperty("changes")[0];
        Assert.Equal((500, 1500), (change.GetProperty("old").GetDouble(), change.GetProperty("new").GetDouble()));

        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        // The radius field itself: the bare digits also turn up in ids and times.
        await using var count = new NpgsqlCommand("""SELECT count(*) FROM incident.outbox WHERE payload LIKE '%"radiusM":1500%'""", connection);
        Assert.Equal(1L, await count.ExecuteScalarAsync());
    }

    [Theory]
    [InlineData("""{"shape":{"type":"circle","radiusM":10},"expectedVersion":1}""", "search-area.out-of-range")]
    [InlineData("""{"shape":{"type":"circle","radiusM":60000},"expectedVersion":1}""", "search-area.out-of-range")]
    [InlineData("""{"shape":{"type":"polygon"},"expectedVersion":1}""", "search-area.shape-not-supported")]
    public async Task A_radius_outside_the_limits_and_another_shape_are_rejected(string body, string reason)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        using var response = await client.PutAsync(new Uri($"/v1/incidents/{incident.IncidentId}/search-area", UriKind.Relative), Body(body));

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal(reason, await ReasonOf(response));
    }

    // FR-216 AC 1, 2.
    [Fact]
    public async Task The_list_filters_by_state_counts_active_participants_and_pages_newest_first()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var first = await OpenAsync(client, "First");
        var second = await OpenAsync(client, "Second");
        var third = await OpenAsync(client, "Third");
        using var simulator = factory.ClientFor("controller");
        for (var i = 0; i < 2; i++)
        {
            using var created = await simulator.PostAsync(new Uri($"/v1/incidents/{second.IncidentId}/simulated-participations", UriKind.Relative), Body($$"""{"displayName":"S{{i}}","requestId":"{{Guid.NewGuid()}}"}"""));
            created.EnsureSuccessStatusCode();
        }

        await using (var connection = new NpgsqlConnection(factory.ConnectionString))
        {
            await connection.OpenAsync();
            await using var close = new NpgsqlCommand($"UPDATE incident.incidents SET state = 'closed' WHERE id = '{first.IncidentId}'", connection);
            await close.ExecuteNonQueryAsync();
        }

        var all = (await client.GetFromJsonAsync<IncidentListPage>(new Uri("/v1/incidents", UriKind.Relative), Json))!;
        var open = (await client.GetFromJsonAsync<IncidentListPage>(new Uri("/v1/incidents?state=open", UriKind.Relative), Json))!;
        var closed = (await client.GetFromJsonAsync<IncidentListPage>(new Uri("/v1/incidents?state=closed", UriKind.Relative), Json))!;

        Assert.Equal([third.IncidentId, second.IncidentId, first.IncidentId], all.Items.Select(i => i.Incident.IncidentId));
        Assert.Equal([third.IncidentId, second.IncidentId], open.Items.Select(i => i.Incident.IncidentId));
        Assert.Equal([first.IncidentId], closed.Items.Select(i => i.Incident.IncidentId));
        Assert.Equal(2, all.Items.Single(i => i.Incident.IncidentId == second.IncidentId).ActiveParticipantCount);
        Assert.Equal(0, all.Items.Single(i => i.Incident.IncidentId == third.IncidentId).ActiveParticipantCount);

        var seen = new List<Guid>();
        string? cursor = null;
        do
        {
            var page = (await client.GetFromJsonAsync<IncidentListPage>(new Uri($"/v1/incidents?limit=2{(cursor is null ? string.Empty : $"&cursor={Uri.EscapeDataString(cursor)}")}", UriKind.Relative), Json))!;
            seen.AddRange(page.Items.Select(i => i.Incident.IncidentId));
            cursor = page.NextCursor;
        }
        while (cursor is not null);

        Assert.Equal([third.IncidentId, second.IncidentId, first.IncidentId], seen);
    }

    [Theory]
    [InlineData("?state=archived")]
    [InlineData("?limit=0")]
    [InlineData("?limit=101")]
    [InlineData("?cursor=garbage")]
    public async Task Invalid_list_parameters_are_rejected(string query)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");

        using var response = await client.GetAsync(new Uri($"/v1/incidents{query}", UriKind.Relative));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task The_lookup_returns_one_incident_or_404_and_the_list_needs_incidents_view()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        using var casual = factory.ClientFor("casual");

        var item = (await client.GetFromJsonAsync<IncidentListItem>(new Uri($"/v1/incidents/{incident.IncidentId}", UriKind.Relative), Json))!;
        using var missing = await client.GetAsync(new Uri($"/v1/incidents/{Guid.NewGuid()}", UriKind.Relative));
        using var denied = await casual.GetAsync(new Uri("/v1/incidents", UriKind.Relative));

        Assert.Equal(incident.IncidentId, item.Incident.IncidentId);
        Assert.Equal("incident.not-found", await ReasonOf(missing));
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
    }

    // AC 5: FR-215 AC 1, 2.
    [Fact]
    public async Task Two_incidents_do_not_share_details_search_areas_or_logs()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var one = await OpenAsync(client, "One");
        var two = await OpenAsync(client, "Two");

        (await PatchAsync(client, one.IncidentId, $$"""{"name":"One edited","type":"child","expectedVersion":{{one.Version}}}""")).EnsureSuccessStatusCode();
        (await client.PutAsync(new Uri($"/v1/incidents/{one.IncidentId}/search-area", UriKind.Relative), Body("""{"shape":{"type":"circle","radiusM":900},"expectedVersion":2}"""))).EnsureSuccessStatusCode();

        var other = (await client.GetFromJsonAsync<IncidentListItem>(new Uri($"/v1/incidents/{two.IncidentId}", UriKind.Relative), Json))!.Incident;
        Assert.Equal(("Two", "other", 500d, two.Version), (other.Name, other.Type, other.SearchAreaShape.RadiusM, other.Version));
        Assert.Single((await LogAsync(client, two.IncidentId)).Items);
        Assert.Equal(3, (await LogAsync(client, one.IncidentId)).Items.Count);
    }

    [Fact]
    public async Task Changing_coverage_settings_is_logged_with_old_and_new_values()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        using var response = await client.PutAsync(new Uri($"/v1/incidents/{incident.IncidentId}/coverage-settings", UriKind.Relative),
            Body($$"""{"settings":{"sweepWidthM":30},"expectedVersion":{{incident.Version}}}"""));

        response.EnsureSuccessStatusCode();
        var entry = (await LogAsync(client, incident.IncidentId)).Items[0];
        Assert.Equal("coverage-settings-changed", entry.Type);
        var change = Assert.Single(entry.Data.GetProperty("changes").EnumerateArray());
        Assert.Equal(("sweepWidthM", 20, 30), (change.GetProperty("field").GetString(), change.GetProperty("old").GetDouble(), change.GetProperty("new").GetDouble()));
    }
}
