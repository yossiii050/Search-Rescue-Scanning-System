using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Json.Schema;

namespace Sar.EdgeGateway.Api.Tests;

public sealed class EdgeGatewayRoutingTests
{
    private const string IncidentId = "11111111-1111-4111-8111-111111111111";
    private const string ParticipationId = "22222222-2222-4222-8222-222222222222";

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

    [Fact]
    public async Task Coverage_snapshot_returns_503_problem_details_with_stream_unavailable_reason_code()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();

        using var response = await client.GetAsync(
            new Uri($"/v1/c2/incidents/{IncidentId}/coverage-snapshot", UriKind.Relative));

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);

        var raw = await response.Content.ReadAsStringAsync();
        var body = JsonNode.Parse(raw)!.AsObject();
        Assert.Equal(503, body["status"]!.GetValue<int>());
        Assert.Equal("stream.unavailable", body["reasonCode"]!.GetValue<string>());
        Assert.False(body.ContainsKey("title"), "Problem Details must not include display text (NFR-1002).");
        Assert.False(body.ContainsKey("detail"), "Problem Details must not include display text (NFR-1002).");

        ValidateAgainstCommonProblemSchema(body);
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

    private static void ValidateAgainstCommonProblemSchema(JsonNode payload)
    {
        var repoRoot = FindRepoRoot();
        var commonSchemaPath = Path.Combine(repoRoot, "contracts", "schemas", "common.schema.json");
        var commonSchemaText = File.ReadAllText(commonSchemaPath);
        var commonSchema = JsonSchema.FromText(commonSchemaText);

        var options = new EvaluationOptions
        {
            OutputFormat = OutputFormat.List,
        };
        options.SchemaRegistry.Register(commonSchema);

        var wrapper = JsonSchema.FromText("""{"$ref": "https://sar.local/contracts/schemas/common.schema.json#/$defs/Problem"}""");
        var result = wrapper.Evaluate(payload, options);
        Assert.True(result.IsValid, $"Coverage 503 response failed Problem schema validation: {JsonSerializer.Serialize(result)}");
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
