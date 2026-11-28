using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Npgsql;
using Sar.Contracts;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

/// <summary>S5-06 (#178): reference points (FR-205, FR-206).</summary>
[Collection("infrastructure")]
public sealed class ReferencePointTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static async Task<IncidentSummary> OpenAsync(HttpClient client)
    {
        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative),
            Body("""{"name":"Ref test","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        return (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!;
    }

    private static async Task<OperationsSnapshot> SnapshotAsync(HttpClient client, Guid incident) =>
        (await client.GetFromJsonAsync<OperationsSnapshot>(new Uri($"/v1/c2/incidents/{incident}/operations-snapshot", UriKind.Relative), Json))!;

    private static Task<HttpResponseMessage> AddAsync(HttpClient client, Guid incident, string json) =>
        client.PostAsync(new Uri($"/v1/incidents/{incident}/reference-points", UriKind.Relative), Body(json));

    private static Task<HttpResponseMessage> PatchAsync(HttpClient client, Guid id, string json) =>
        client.SendAsync(new HttpRequestMessage(HttpMethod.Patch, new Uri($"/v1/reference-points/{id}", UriKind.Relative)) { Content = Body(json) });

    private static string Add(string type = "pls", double lat = 31.02, double lon = 34.96, string? extra = null) =>
        $$"""{"type":"{{type}}","location":{"lat":{{lat}},"lon":{{lon}}},"requestId":"{{Guid.NewGuid()}}"{{extra}}}""";

    private static async Task<string?> ReasonOf(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    private static async Task<LogPage> LogAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<LogPage>(new Uri($"/v1/incidents/{id}/log", UriKind.Relative), Json))!;

    // FR-205 AC 2: the primary point exists from the opening, type ipp, location of the request.
    [Fact]
    public async Task Opening_an_incident_creates_the_primary_point_that_the_snapshot_and_the_log_carry()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        var snapshot = await SnapshotAsync(client, incident.IncidentId);

        var primary = Assert.Single(snapshot.ReferencePoints!);
        Assert.Equal(("ipp", true, 1L, 31.01, 34.95), (primary.Type, primary.IsPrimary, primary.Version, primary.Location.Lat, primary.Location.Lon));
        var opened = (await LogAsync(client, incident.IncidentId)).Items.Single(e => e.Type == "incident-opened");
        Assert.Contains(opened.Refs, r => r.Kind == "reference-point" && r.Id == primary.ReferencePointId);
    }

    // FR-205 AC 1, 3; FR-206 AC 1, 4.
    [Fact]
    public async Task A_point_can_be_added_with_type_time_source_and_confidence_and_is_never_primary()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        using var response = await AddAsync(client, incident.IncidentId,
            Add("pls", extra: ""","time":"2026-11-27T07:30:00.000Z","source":"mother, by phone","confidence":"high" """.TrimEnd()));

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var point = (await response.Content.ReadFromJsonAsync<ReferencePoint>(Json))!;
        Assert.Equal(("pls", false, "mother, by phone", "high", 1L), (point.Type, point.IsPrimary, point.Source, point.Confidence, point.Version));
        Assert.Equal(DateTimeOffset.Parse("2026-11-27T07:30:00Z", System.Globalization.CultureInfo.InvariantCulture), point.Time);
        Assert.Equal(2, (await SnapshotAsync(client, incident.IncidentId)).ReferencePoints!.Count);
        var entry = (await LogAsync(client, incident.IncidentId)).Items[0];
        Assert.Equal("reference-point-added", entry.Type);
        Assert.Equal(point.ReferencePointId, Assert.Single(entry.Refs).Id);
        Assert.Equal("pls", entry.Data.GetProperty("type").GetString());
    }

    [Fact]
    public async Task A_repeated_request_id_returns_the_original_point()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var body = Add();

        var first = (await (await AddAsync(client, incident.IncidentId, body)).Content.ReadFromJsonAsync<ReferencePoint>(Json))!;
        var again = (await (await AddAsync(client, incident.IncidentId, body)).Content.ReadFromJsonAsync<ReferencePoint>(Json))!;

        Assert.Equal(first.ReferencePointId, again.ReferencePointId);
        Assert.Equal(2, (await SnapshotAsync(client, incident.IncidentId)).ReferencePoints!.Count);
    }

    [Theory]
    [InlineData("""{"type":"pls","requestId":"7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02"}""", 400, "request.schema-invalid")]
    [InlineData("""{"type":"pls","location":{"lat":131,"lon":1},"requestId":"7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02"}""", 400, "request.schema-invalid")]
    [InlineData("""{"type":"pls","location":{"lat":1,"lon":1},"source":"","requestId":"7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02"}""", 400, "request.schema-invalid")]
    [InlineData("""{"type":"volcano","location":{"lat":1,"lon":1},"requestId":"7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02"}""", 422, "catalog.unknown-code")]
    [InlineData("""{"type":"pls","location":{"lat":1,"lon":1},"confidence":"certain","requestId":"7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02"}""", 422, "catalog.unknown-code")]
    public async Task An_invalid_point_is_rejected_with_a_reason_code(string body, int status, string reason)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        using var response = await AddAsync(client, incident.IncidentId, body);

        Assert.Equal(status, (int)response.StatusCode);
        Assert.Equal(reason, await ReasonOf(response));
        Assert.Single((await SnapshotAsync(client, incident.IncidentId)).ReferencePoints!);
    }

    // FR-206 AC 1: a point can be edited, optional fields cleared with null, an absent field is kept.
    [Fact]
    public async Task Editing_changes_the_given_fields_clears_nulls_keeps_absent_ones_and_logs_old_and_new()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var point = (await (await AddAsync(client, incident.IncidentId, Add("pls", extra: ""","source":"witness","confidence":"low" """.TrimEnd()))).Content.ReadFromJsonAsync<ReferencePoint>(Json))!;

        using var response = await PatchAsync(client, point.ReferencePointId, """{"type":"lkp","source":null,"expectedVersion":1}""");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var edited = (await response.Content.ReadFromJsonAsync<ReferencePoint>(Json))!;
        Assert.Equal(("lkp", null, "low", 2L), (edited.Type, edited.Source, edited.Confidence, edited.Version));
        var entry = (await LogAsync(client, incident.IncidentId)).Items[0];
        Assert.Equal("reference-point-changed", entry.Type);
        var fields = entry.Data.GetProperty("changes").EnumerateArray().Select(c => c.GetProperty("field").GetString()!).Order().ToArray();
        Assert.Equal(["source", "type"], fields);
    }

    [Theory]
    [InlineData("""{"expectedVersion":1}""")]
    [InlineData("""{"type":"lkp"}""")]
    [InlineData("""{"type":null,"expectedVersion":1}""")]
    [InlineData("""{"location":null,"expectedVersion":1}""")]
    [InlineData("""{"isPrimary":true,"expectedVersion":1}""")]
    [InlineData("""{"time":"not a time","expectedVersion":1}""")]
    [InlineData("""{"location":{"lat":200,"lon":1},"expectedVersion":1}""")]
    [InlineData("not json")]
    public async Task An_invalid_edit_is_rejected(string body)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var point = (await (await AddAsync(client, incident.IncidentId, Add())).Content.ReadFromJsonAsync<ReferencePoint>(Json))!;

        using var response = await PatchAsync(client, point.ReferencePointId, body);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("request.schema-invalid", await ReasonOf(response));
    }

    [Fact]
    public async Task A_stale_version_is_a_conflict_with_who_and_when_and_unknown_points_are_404()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        using var other = factory.ClientFor("viewer");
        var incident = await OpenAsync(client);
        var point = (await (await AddAsync(client, incident.IncidentId, Add())).Content.ReadFromJsonAsync<ReferencePoint>(Json))!;
        (await PatchAsync(other, point.ReferencePointId, """{"source":"first","expectedVersion":1}""")).EnsureSuccessStatusCode();

        using var stale = await PatchAsync(client, point.ReferencePointId, """{"source":"second","expectedVersion":1}""");
        using var missing = await PatchAsync(client, Guid.NewGuid(), """{"source":"x","expectedVersion":1}""");

        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var data = JsonDocument.Parse(await stale.Content.ReadAsStringAsync()).RootElement.GetProperty("data");
        Assert.Equal(2, data.GetProperty("currentVersion").GetInt64());
        Assert.Contains("viewer", data.GetProperty("changedBy").GetString(), StringComparison.OrdinalIgnoreCase);
        Assert.Equal("reference-point.not-found", await ReasonOf(missing));
    }

    // FR-206 AC 2.
    [Fact]
    public async Task Moving_the_primary_point_moves_the_search_area_and_publishes_both_events_and_logs_it()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var primary = (await SnapshotAsync(client, incident.IncidentId)).ReferencePoints!.Single();

        using var response = await PatchAsync(client, primary.ReferencePointId, """{"location":{"lat":31.03,"lon":34.97},"expectedVersion":1}""");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var moved = (await response.Content.ReadFromJsonAsync<ReferencePoint>(Json))!;
        Assert.Equal((31.03, 34.97, 2L), (moved.Location.Lat, moved.Location.Lon, moved.Version));
        var now = (await SnapshotAsync(client, incident.IncidentId)).Incident;
        Assert.Equal((31.03, 34.97, incident.Version + 1), (now.PrimaryReferencePoint.Lat, now.PrimaryReferencePoint.Lon, now.Version));
        Assert.Equal(500, now.SearchAreaShape.RadiusM); // the radius is unchanged

        var types = (await LogAsync(client, incident.IncidentId)).Items.Take(2).Select(e => e.Type).Order().ToArray();
        Assert.Equal(["reference-point-moved", "search-area-changed"], types);
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var count = new NpgsqlCommand("SELECT count(*) FROM incident.outbox WHERE payload LIKE '%reference-point-upserted%' OR payload LIKE '%\"version\":2%'", connection);
        Assert.True((long)(await count.ExecuteScalarAsync())! >= 2);
    }

    [Fact]
    public async Task Moving_another_point_leaves_the_incident_and_its_search_area_alone()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var point = (await (await AddAsync(client, incident.IncidentId, Add())).Content.ReadFromJsonAsync<ReferencePoint>(Json))!;

        (await PatchAsync(client, point.ReferencePointId, """{"location":{"lat":31.5,"lon":35.0},"expectedVersion":1}""")).EnsureSuccessStatusCode();

        var now = (await SnapshotAsync(client, incident.IncidentId)).Incident;
        Assert.Equal((31.01, 34.95, incident.Version), (now.PrimaryReferencePoint.Lat, now.PrimaryReferencePoint.Lon, now.Version));
    }

    // FR-205 AC 3: exactly one primary per incident, enforced by the database.
    [Fact]
    public async Task Exactly_one_primary_point_exists_per_incident_at_all_times()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        for (var i = 0; i < 3; i++)
        {
            (await AddAsync(client, incident.IncidentId, Add())).EnsureSuccessStatusCode();
        }

        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var primaries = new NpgsqlCommand($"SELECT count(*) FROM incident.reference_points WHERE incident_id = '{incident.IncidentId}' AND is_primary", connection);
        Assert.Equal(1L, await primaries.ExecuteScalarAsync());
        await using var second = new NpgsqlCommand($"INSERT INTO incident.reference_points (id, incident_id, type, lat, lon, is_primary, changed_at, version) VALUES (gen_random_uuid(), '{incident.IncidentId}', 'ipp', 1, 1, TRUE, now(), 1)", connection);
        var error = await Assert.ThrowsAsync<PostgresException>(() => second.ExecuteNonQueryAsync());
        Assert.Equal(PostgresErrorCodes.UniqueViolation, error.SqlState);
    }

    [Fact]
    public async Task A_closed_incident_rejects_adding_and_editing_points()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var point = (await (await AddAsync(client, incident.IncidentId, Add())).Content.ReadFromJsonAsync<ReferencePoint>(Json))!;
        await using (var connection = new NpgsqlConnection(factory.ConnectionString))
        {
            await connection.OpenAsync();
            await using var close = new NpgsqlCommand("UPDATE incident.incidents SET state = 'closed'", connection);
            await close.ExecuteNonQueryAsync();
        }

        using var add = await AddAsync(client, incident.IncidentId, Add());
        using var edit = await PatchAsync(client, point.ReferencePointId, """{"source":"late","expectedVersion":1}""");

        Assert.Equal("incident.not-open", await ReasonOf(add));
        Assert.Equal("incident.not-open", await ReasonOf(edit));
    }

    [Theory]
    [InlineData("casual", HttpStatusCode.Forbidden)]
    [InlineData("viewer", HttpStatusCode.Created)]
    [InlineData("controller", HttpStatusCode.Created)]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    public async Task Managing_points_needs_the_capability(string? principal, HttpStatusCode expected)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var owner = factory.ClientFor("ic");
        var incident = await OpenAsync(owner);
        using var client = factory.ClientFor(principal);

        using var response = await AddAsync(client, incident.IncidentId, Add());

        Assert.Equal(expected, response.StatusCode);
    }

    [Fact]
    public async Task Points_of_one_incident_are_not_in_another_snapshot()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var one = await OpenAsync(client);
        var two = await OpenAsync(client);
        (await AddAsync(client, one.IncidentId, Add())).EnsureSuccessStatusCode();

        Assert.Equal(2, (await SnapshotAsync(client, one.IncidentId)).ReferencePoints!.Count);
        Assert.Single((await SnapshotAsync(client, two.IncidentId)).ReferencePoints!);
    }
}
