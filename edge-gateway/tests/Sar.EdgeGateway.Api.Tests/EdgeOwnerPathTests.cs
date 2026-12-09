using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Sar.Testing;

namespace Sar.EdgeGateway.Api.Tests;

[CollectionDefinition("edge-keycloak")]
public sealed class EdgeKeycloakTestGroup : ICollectionFixture<KeycloakFixture>;

/// <summary>S8-11 owner paths through YARP using access tokens issued by the imported Keycloak realm.</summary>
[Collection("edge-keycloak")]
[Trait("Category", "Integration")]
public sealed class EdgeOwnerPathTests(KeycloakFixture keycloak)
{
    [Fact]
    public async Task Owned_batch_upload_succeeds_through_edge_and_non_owner_gets_contract_forbidden()
    {
        var (harness, participationId, ownerToken, otherToken) = await StartAsync();
        await using (harness)
        using (var client = harness.CreateHttpClient())
        {
            var now = DateTimeOffset.UtcNow;
            var body = new
            {
                batchId = Guid.NewGuid(),
                participationId,
                sourceId = "field-phone-1",
                sourceType = "phone",
                precisionClass = "consumer-gnss",
                sentAt = now,
                reports = new[] { new { seq = 1, deviceTime = now, lat = 31.77, lon = 35.21, horizontalAccuracyM = 5.0 } },
            };

            using var ownerResponse = await SendAsync(client, HttpMethod.Post, "/v1/telemetry/batches", ownerToken, body);
            using var otherResponse = await SendAsync(client, HttpMethod.Post, "/v1/telemetry/batches", otherToken, body);

            Assert.Equal(HttpStatusCode.OK, ownerResponse.StatusCode);
            await AssertNotOwnedAsync(otherResponse);
        }
    }

    [Fact]
    public async Task Owned_priority_event_succeeds_through_edge_and_non_owner_gets_contract_forbidden()
    {
        var (harness, participationId, ownerToken, otherToken) = await StartAsync();
        await using (harness)
        using (var client = harness.CreateHttpClient())
        {
            var eventId = Guid.NewGuid();
            var body = new
            {
                eventId,
                participationId,
                sourceId = "field-phone-1",
                sourceType = "phone",
                type = "sos",
                deviceTime = DateTimeOffset.UtcNow,
                payload = new { text = "Need assistance" },
            };

            using var ownerResponse = await SendAsync(client, HttpMethod.Post, "/v1/telemetry/priority-events", ownerToken, body);
            using var otherResponse = await SendAsync(client, HttpMethod.Post, "/v1/telemetry/priority-events", otherToken, body);

            Assert.Equal(HttpStatusCode.Accepted, ownerResponse.StatusCode);
            await AssertNotOwnedAsync(otherResponse);
        }
    }

    [Fact]
    public async Task Downlink_pull_and_ack_succeed_for_owner_and_are_forbidden_for_non_owner()
    {
        var (harness, participationId, ownerToken, otherToken) = await StartAsync();
        await using (harness)
        using (var client = harness.CreateHttpClient())
        {
            using var ownerPull = await SendAsync(client, HttpMethod.Get, $"/v1/telemetry/downlink?participationId={participationId:D}&afterSeq=0", ownerToken);
            using var otherPull = await SendAsync(client, HttpMethod.Get, $"/v1/telemetry/downlink?participationId={participationId:D}&afterSeq=0", otherToken);
            Assert.Equal(HttpStatusCode.OK, ownerPull.StatusCode);
            await AssertNotOwnedAsync(otherPull);

            var ack = new { participationId, throughSeq = 0 };
            using var ownerAck = await SendAsync(client, HttpMethod.Post, "/v1/telemetry/downlink/ack", ownerToken, ack);
            using var otherAck = await SendAsync(client, HttpMethod.Post, "/v1/telemetry/downlink/ack", otherToken, ack);
            Assert.Equal(HttpStatusCode.NoContent, ownerAck.StatusCode);
            await AssertNotOwnedAsync(otherAck);
        }
    }

    [Fact]
    public async Task Field_hub_subscription_succeeds_for_owner_and_returns_contract_error_for_non_owner()
    {
        var (harness, participationId, ownerToken, otherToken) = await StartAsync();
        await using (harness)
        await using (var owner = CreateFieldConnection(harness, ownerToken))
        await using (var other = CreateFieldConnection(harness, otherToken))
        {
            await owner.StartAsync();
            var result = await owner.InvokeAsync<JsonElement>("subscribeParticipation", participationId);
            Assert.True(result.TryGetProperty("serverTime", out _));

            await other.StartAsync();
            var error = await Assert.ThrowsAsync<HubException>(() => other.InvokeAsync<JsonElement>("subscribeParticipation", participationId));
            Assert.Contains("auth.capability-missing", error.Message, StringComparison.Ordinal);
        }
    }

    private async Task<(EdgeGatewayTestHarness Harness, Guid ParticipationId, string OwnerToken, string OtherToken)> StartAsync()
    {
        var owner = await keycloak.CreateUserAsync();
        var other = await keycloak.CreateUserAsync();
        var participationId = Guid.NewGuid();
        var scenario = new EdgeOwnerScenario(keycloak.Issuer, owner.Id, participationId);
        var harness = await EdgeGatewayTestHarness.StartAsync(ownerScenario: scenario);
        return (harness, participationId, await keycloak.UserTokenAsync(owner), await keycloak.UserTokenAsync(other));
    }

    private static HubConnection CreateFieldConnection(EdgeGatewayTestHarness harness, string token) =>
        new HubConnectionBuilder()
            .WithUrl(new Uri(harness.GatewayAddress, "/hubs/field"), options =>
            {
                options.AccessTokenProvider = () => Task.FromResult<string?>(token);
                options.Transports = HttpTransportType.WebSockets;
                options.WebSocketConfiguration = socket => socket.SetRequestHeader("Origin", EdgeGatewayTestHarness.AllowedOrigin);
            })
            .Build();

    private static async Task<HttpResponseMessage> SendAsync(HttpClient client, HttpMethod method, string path, string token, object? body = null)
    {
        using var request = new HttpRequestMessage(method, path);
        request.Headers.Authorization = new("Bearer", token);
        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }

        return await client.SendAsync(request);
    }

    private static async Task AssertNotOwnedAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("participation.not-owned", body.GetProperty("reasonCode").GetString());
    }
}
