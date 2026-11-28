using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

[Collection("infrastructure")]
public sealed class IncidentApiTests(InfrastructureFixture infra)
{
    private static StringContent Json(string text) => new(text, Encoding.UTF8, "application/json");

    private static string Valid(string? mode = null) =>
        $$"""{"name":"Exercise Negev 1","primaryReferencePoint":{"lat":31.01,"lon":34.95}{{(mode is null ? string.Empty : $",\"mode\":\"{mode}\"")}}}""";

    private static async Task<string?> ReasonOf(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    [Theory]
    [InlineData("""{"primaryReferencePoint":{"lat":31.01,"lon":34.95}}""")]
    [InlineData("""{"name":"x"}""")]
    [InlineData("""{"name":"   ","primaryReferencePoint":{"lat":31.01,"lon":34.95}}""")]
    [InlineData("""{"name":"x","primaryReferencePoint":{"lat":131.01,"lon":34.95}}""")]
    [InlineData("""{"name":"x","primaryReferencePoint":{"lat":31.01}}""")]
    [InlineData("not json")]
    [InlineData("")]
    public async Task Request_without_a_valid_name_or_reference_point_is_rejected_with_a_reason_code(string body)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");

        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative), Json(body));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("request.schema-invalid", await ReasonOf(response));
    }

    [Theory]
    [InlineData("ic")]
    [InlineData("viewer")]
    public async Task Creating_a_real_incident_is_rejected_under_the_v1_configuration(string principal)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor(principal);

        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative), Json(Valid("real")));

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal("incident.mode-not-allowed", await ReasonOf(response));
    }

    [Fact]
    public async Task Exercise_controller_cannot_open_a_real_incident_because_its_grant_is_exercise_only()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("controller");

        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative), Json(Valid("real")));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.Equal("auth.capability-missing", await ReasonOf(response));
    }

    [Fact]
    public async Task Unauthenticated_and_unauthorized_callers_are_refused()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);

        using var anonymous = await factory.ClientFor(null).PostAsync(new Uri("/v1/incidents", UriKind.Relative), Json(Valid()));
        using var casual = await factory.ClientFor("casual").PostAsync(new Uri("/v1/incidents", UriKind.Relative), Json(Valid()));

        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, casual.StatusCode);
        Assert.Equal("auth.capability-missing", await ReasonOf(casual));
    }

    [Fact]
    public async Task Legitimate_requests_write_no_security_event_but_a_denial_writes_exactly_one()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);

        using var allowed = await factory.ClientFor("controller").PostAsync(new Uri("/v1/incidents", UriKind.Relative), Json(Valid("exercise")));
        Assert.Equal(HttpStatusCode.Created, allowed.StatusCode);
        Assert.DoesNotContain(factory.Logged, e => e.Category == "Sar.Security");

        using var denied = await factory.ClientFor("casual").PostAsync(new Uri("/v1/incidents", UriKind.Relative), Json(Valid("exercise")));
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        Assert.Single(factory.Logged, e => e.Category == "Sar.Security" && e.EventId == 5001);
    }

    [Fact]
    public async Task Caller_without_the_capability_gets_403_even_with_a_malformed_body_and_the_body_is_not_parsed()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("casual");

        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative), Json("not json"));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.Equal("auth.capability-missing", await ReasonOf(response));
    }

    [Theory]
    [InlineData("ic", null)]
    [InlineData("controller", null)]
    [InlineData("controller", "exercise")]
    public async Task Opening_an_incident_returns_201_with_the_summary_of_the_contract(string principal, string? mode)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor(principal);

        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative), Json(Valid(mode)));
        var text = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var contract = ContractSchemas.Validate("c2", "IncidentSummary", text);
        Assert.True(contract.IsValid, string.Join("; ", contract.Errors));
        var body = JsonDocument.Parse(text).RootElement;
        Assert.Equal($"/v1/incidents/{body.GetProperty("incidentId").GetGuid():D}", response.Headers.Location!.ToString());
        Assert.Equal("exercise", body.GetProperty("mode").GetString());
        Assert.Equal("open", body.GetProperty("state").GetString());
        Assert.Equal(1, body.GetProperty("version").GetInt32());
        Assert.Equal("Exercise Negev 1", body.GetProperty("name").GetString());
        // FR-207 AC 1: the configured default radius, as a 64-vertex polygon (65 positions, closed ring).
        Assert.Equal(500, body.GetProperty("searchAreaShape").GetProperty("radiusM").GetDouble());
        Assert.Equal(65, body.GetProperty("searchArea").GetProperty("coordinates")[0].GetArrayLength());
    }

    [Fact]
    public async Task Search_area_polygon_has_the_configured_radius_around_the_reference_point()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: new() { ["Sar:Operations:Incident:DefaultSearchRadiusM"] = "1000" });
        using var client = factory.ClientFor("ic");

        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative), Json(Valid()));
        var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;

        Assert.Equal(1000, body.GetProperty("searchAreaShape").GetProperty("radiusM").GetDouble());
        foreach (var vertex in body.GetProperty("searchArea").GetProperty("coordinates")[0].EnumerateArray())
        {
            var lon = vertex[0].GetDouble();
            var lat = vertex[1].GetDouble();
            var meters = HaversineMeters(31.01, 34.95, lat, lon);
            Assert.InRange(meters, 995, 1005);
        }
    }

    [Fact]
    public async Task Snapshot_of_a_new_incident_validates_against_the_contract_with_its_sequence_and_no_participants()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var ic = factory.ClientFor("ic");
        var created = await (await ic.PostAsync(new Uri("/v1/incidents", UriKind.Relative), Json(Valid()))).Content.ReadFromJsonAsync<JsonElement>();
        var id = created.GetProperty("incidentId").GetGuid();

        using var viewer = factory.ClientFor("viewer");
        using var response = await viewer.GetAsync(new Uri($"/v1/c2/incidents/{id:D}/operations-snapshot", UriKind.Relative));
        var text = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var contract = ContractSchemas.Validate("c2", "OperationsSnapshot", text);
        Assert.True(contract.IsValid, string.Join("; ", contract.Errors));
        var body = JsonDocument.Parse(text).RootElement;
        Assert.Equal(3, body.GetProperty("asOfSeq").GetInt64()); // incident update, primary reference point, log entry (ICD-004 section 3)
        Assert.Equal(id, body.GetProperty("incident").GetProperty("incidentId").GetGuid());
        Assert.Equal(0, body.GetProperty("participants").GetArrayLength());
    }

    [Fact]
    public async Task Snapshot_needs_c2_view_and_an_existing_incident()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);

        using var casual = await factory.ClientFor("casual").GetAsync(new Uri($"/v1/c2/incidents/{Guid.NewGuid():D}/operations-snapshot", UriKind.Relative));
        using var missing = await factory.ClientFor("viewer").GetAsync(new Uri($"/v1/c2/incidents/{Guid.NewGuid():D}/operations-snapshot", UriKind.Relative));
        using var anonymous = await factory.ClientFor(null).GetAsync(new Uri($"/v1/c2/incidents/{Guid.NewGuid():D}/operations-snapshot", UriKind.Relative));

        Assert.Equal(HttpStatusCode.Forbidden, casual.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal("incident.not-found", await ReasonOf(missing));
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
    }

    [Fact]
    public async Task Every_endpoint_except_health_declares_its_capability()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var sources = factory.Services.GetServices<EndpointDataSource>();

        var unguarded = sources.SelectMany(s => s.Endpoints).OfType<RouteEndpoint>()
            .Where(e => e.RoutePattern.RawText is { } path && !path.StartsWith("/health", StringComparison.Ordinal))
            .Where(e => e.Metadata.GetMetadata<Sar.Authorization.CapabilityRequirement>() is null)
            .Select(e => e.RoutePattern.RawText)
            .ToList();

        Assert.Empty(unguarded);
    }

    private static double HaversineMeters(double lat1, double lon1, double lat2, double lon2)
    {
        const double R = 6_371_008.8;
        static double Rad(double d) => d * Math.PI / 180;
        var dLat = Rad(lat2 - lat1);
        var dLon = Rad(lon2 - lon1);
        var a = (Math.Sin(dLat / 2) * Math.Sin(dLat / 2)) + (Math.Cos(Rad(lat1)) * Math.Cos(Rad(lat2)) * Math.Sin(dLon / 2) * Math.Sin(dLon / 2));
        return 2 * R * Math.Asin(Math.Sqrt(a));
    }
}
