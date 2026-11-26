using System.Net;

namespace Sar.EdgeGateway.Api.Tests;

public sealed class EdgeGatewayCorsTests
{
    private const string IncidentId = "11111111-1111-4111-8111-111111111111";

    [Theory]
    [InlineData($"/v1/c2/incidents/{IncidentId}/telemetry-snapshot")]
    [InlineData($"/v1/c2/incidents/{IncidentId}/operations-snapshot")]
    [InlineData($"/v1/c2/incidents/{IncidentId}/coverage-snapshot")]
    [InlineData($"/v1/c2/incidents/{IncidentId}/tracks")]
    [InlineData("/hubs/c2/negotiate")]
    public async Task Preflight_from_configured_origin_is_allowed(string path)
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(HttpMethod.Options, path);
        request.Headers.Add("Origin", EdgeGatewayTestHarness.AllowedOrigin);
        request.Headers.Add("Access-Control-Request-Method", "GET");
        request.Headers.Add("Access-Control-Request-Headers", "Authorization");

        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Assert.Equal(
            EdgeGatewayTestHarness.AllowedOrigin,
            response.Headers.GetValues("Access-Control-Allow-Origin").Single());
        Assert.Equal("true", response.Headers.GetValues("Access-Control-Allow-Credentials").Single());
    }

    [Theory]
    [InlineData($"/v1/c2/incidents/{IncidentId}/telemetry-snapshot")]
    [InlineData($"/v1/c2/incidents/{IncidentId}/operations-snapshot")]
    [InlineData($"/v1/c2/incidents/{IncidentId}/coverage-snapshot")]
    [InlineData($"/v1/c2/incidents/{IncidentId}/tracks")]
    [InlineData("/hubs/c2/negotiate")]
    public async Task Preflight_from_non_configured_origin_is_refused_by_cors(string path)
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(HttpMethod.Options, path);
        request.Headers.Add("Origin", EdgeGatewayTestHarness.DisallowedOrigin);
        request.Headers.Add("Access-Control-Request-Method", "GET");

        using var response = await client.SendAsync(request);

        Assert.False(
            response.Headers.Contains("Access-Control-Allow-Origin"),
            "Non-configured origins must not receive Access-Control-Allow-Origin.");
    }

    [Fact]
    public async Task Actual_request_from_configured_origin_receives_cors_headers_and_disallowed_origin_does_not()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();

        using var allowedRequest = new HttpRequestMessage(
            HttpMethod.Get,
            $"/v1/c2/incidents/{IncidentId}/telemetry-snapshot");
        allowedRequest.Headers.Add("Origin", EdgeGatewayTestHarness.AllowedOrigin);
        using var allowedResponse = await client.SendAsync(allowedRequest);

        Assert.Equal(HttpStatusCode.OK, allowedResponse.StatusCode);
        Assert.Equal(
            EdgeGatewayTestHarness.AllowedOrigin,
            allowedResponse.Headers.GetValues("Access-Control-Allow-Origin").Single());

        using var disallowedRequest = new HttpRequestMessage(
            HttpMethod.Get,
            $"/v1/c2/incidents/{IncidentId}/telemetry-snapshot");
        disallowedRequest.Headers.Add("Origin", EdgeGatewayTestHarness.DisallowedOrigin);
        using var disallowedResponse = await client.SendAsync(disallowedRequest);

        Assert.False(disallowedResponse.Headers.Contains("Access-Control-Allow-Origin"));
    }
}
