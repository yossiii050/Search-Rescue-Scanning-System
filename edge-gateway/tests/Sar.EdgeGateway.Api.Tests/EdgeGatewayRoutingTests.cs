using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Yarp.ReverseProxy.Configuration;

namespace Sar.EdgeGateway.Api.Tests;

public sealed class EdgeGatewayRoutingTests
{
    private const string IncidentId = "11111111-1111-4111-8111-111111111111";
    private const string ParticipationId = "22222222-2222-4222-8222-222222222222";
    private const string OtherParticipationId = "33333333-3333-4333-8333-333333333333";

    /// <summary>
    /// Regression (S3-09 AC 3): the routes that existed before S3-09 still reach the same upstream
    /// with the same method. Rows must not be removed or changed; new routes get their own tests.
    /// </summary>
    [Theory]
    [InlineData("GET", $"/v1/c2/incidents/{IncidentId}/telemetry-snapshot", "telemetry")]
    [InlineData("GET", $"/v1/c2/incidents/{IncidentId}/operations-snapshot", "operations")]
    [InlineData("POST", "/v1/telemetry/batches", "telemetry")]
    [InlineData("GET", $"/v1/telemetry/downlink?participationId={ParticipationId}", "telemetry")]
    [InlineData("POST", "/v1/incidents", "operations")]
    [InlineData("POST", $"/v1/incidents/{IncidentId}/simulated-participations", "operations")]
    [InlineData("POST", $"/v1/participations/{ParticipationId}/state", "operations")]
    [InlineData("POST", "/v1/simulator/runs", "simulator")]
    [InlineData("POST", "/hubs/c2/negotiate?negotiateVersion=1", "realtime-gateway")]
    public async Task All_c2_and_api_endpoints_are_reached_through_one_gateway_origin(
        string method,
        string pathAndQuery,
        string expectedUpstream)
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(new HttpMethod(method), pathAndQuery);

        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(expectedUpstream, body.GetProperty("upstream").GetString());
        Assert.Equal(method, body.GetProperty("method").GetString());
    }

    /// <summary>
    /// Regression (S3-09 AC 3): the effective YARP route table is exactly the Sprint 2 table plus the two
    /// coverage routes of S3-09. Any other added, removed, or re-pointed route fails this test.
    /// </summary>
    [Fact]
    public async Task Route_table_is_the_sprint_2_table_plus_the_coverage_routes()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        var config = harness.GatewayServices.GetRequiredService<IProxyConfigProvider>().GetConfig();

        var actual = config.Routes
            .Select(route => (route.RouteId, route.Match.Path, route.ClusterId, route.Match.Methods))
            .OrderBy(route => route.RouteId, StringComparer.Ordinal)
            .ToArray();

        (string RouteId, string? Path, string? ClusterId, IReadOnlyList<string>? Methods)[] expected =
        [
            ("c2-coverage-snapshot", "/v1/c2/incidents/{incidentId}/coverage-snapshot", "coverage", null),
            ("c2-coverage-tracks", "/v1/c2/incidents/{incidentId}/tracks", "coverage", null),
            ("c2-hub", "/hubs/c2/{**catch-all}", "realtime-gateway", null),
            ("c2-operations-snapshot", "/v1/c2/incidents/{incidentId}/operations-snapshot", "operations", null),
            ("c2-telemetry-snapshot", "/v1/c2/incidents/{incidentId}/telemetry-snapshot", "telemetry", null),
            ("operations-incidents-api", "/v1/incidents/{**catch-all}", "operations", null),
            ("operations-participations-api", "/v1/participations/{**catch-all}", "operations", null),
            ("simulator-api", "/v1/simulator/{**catch-all}", "simulator", null),
            ("telemetry-api", "/v1/telemetry/{**catch-all}", "telemetry", null),
        ];
        Assert.Equal(expected, actual);
        Assert.All(config.Routes, route => Assert.Equal(EdgeGatewayCorsExtensions.PolicyName, route.CorsPolicy));

        Assert.Equal(
            ["coverage", "operations", "realtime-gateway", "simulator", "telemetry"],
            config.Clusters.Select(cluster => cluster.ClusterId).Order(StringComparer.Ordinal).ToArray());
    }

    /// <summary>S3-09 AC 1: the C2 reaches the coverage snapshot through the single origin (ICD-002 section 4).</summary>
    [Fact]
    public async Task Coverage_snapshot_is_routed_to_coverage()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();

        using var response = await client.GetAsync(
            new Uri($"/v1/c2/incidents/{IncidentId}/coverage-snapshot", UriKind.Relative));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("coverage", body.GetProperty("upstream").GetString());
        Assert.Equal("GET", body.GetProperty("method").GetString());
        Assert.Equal($"/v1/c2/incidents/{IncidentId}/coverage-snapshot", body.GetProperty("path").GetString());
    }

    /// <summary>
    /// S3-09 AC 1: the C2 reaches the raw tracks through the single origin (ICD-002 section 4.2), with the
    /// repeatable <c>participationId</c> and the <c>fromTime</c> query parameters forwarded unchanged.
    /// </summary>
    [Fact]
    public async Task Raw_tracks_are_routed_to_coverage_with_the_query_unchanged()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        const string query =
            $"?participationId={ParticipationId}&participationId={OtherParticipationId}&fromTime=2026-11-26T10%3A00%3A00Z";

        using var response = await client.GetAsync(
            new Uri($"/v1/c2/incidents/{IncidentId}/tracks{query}", UriKind.Relative));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("coverage", body.GetProperty("upstream").GetString());
        Assert.Equal("GET", body.GetProperty("method").GetString());
        Assert.Equal($"/v1/c2/incidents/{IncidentId}/tracks", body.GetProperty("path").GetString());
        Assert.Equal(query, body.GetProperty("query").GetString());
    }

    /// <summary>
    /// S3-09 AC 2: <c>PUT /v1/incidents/{id}/coverage-settings</c> (ICD-004 v0.2 section 1.6), as the demo
    /// script calls it, reaches <c>operations</c> with its method, the published example body, and the
    /// bearer token unchanged.
    /// </summary>
    [Fact]
    public async Task Coverage_settings_change_is_routed_to_operations()
    {
        var requestBody = await File.ReadAllTextAsync(Path.Combine(
            FindRepoRoot(), "contracts", "examples", "operations.ChangeCoverageSettingsRequest.example.json"));
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(
            HttpMethod.Put,
            $"/v1/incidents/{IncidentId}/coverage-settings")
        {
            Content = new StringContent(requestBody, Encoding.UTF8, "application/json"),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "dev:controller");

        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("operations", body.GetProperty("upstream").GetString());
        Assert.Equal("PUT", body.GetProperty("method").GetString());
        Assert.Equal($"/v1/incidents/{IncidentId}/coverage-settings", body.GetProperty("path").GetString());
        Assert.Equal(requestBody, body.GetProperty("body").GetString());
        Assert.Equal("Bearer dev:controller", body.GetProperty("authorization").GetString());
    }

    [Theory]
    [InlineData($"/v1/c2/incidents/{IncidentId}/coverage-snapshot")]
    [InlineData($"/v1/c2/incidents/{IncidentId}/tracks")]
    public async Task Coverage_endpoints_no_longer_answer_with_the_local_503_stub(string path)
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();

        using var response = await client.GetAsync(new Uri(path, UriKind.Relative));

        Assert.NotEqual(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.NotEqual("application/problem+json", response.Content.Headers.ContentType?.MediaType);
    }

    [Fact]
    public async Task Health_endpoints_answer_through_service_defaults()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();

        using var live = await client.GetAsync(new Uri("/health/live", UriKind.Relative));
        using var ready = await client.GetAsync(new Uri("/health/ready", UriKind.Relative));

        Assert.Equal(HttpStatusCode.OK, live.StatusCode);
        Assert.Equal(HttpStatusCode.OK, ready.StatusCode);
    }

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Directory.Build.props")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new DirectoryNotFoundException("Could not locate repository root.");
    }
}
