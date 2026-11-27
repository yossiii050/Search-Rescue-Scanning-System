using System.Text.Json;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Sar.Testing;

namespace Sar.RealtimeGateway.Api.Tests;

/// <summary>Bearer tokens on the hub, incident visibility, and revocation (S4-10, ICD-002 section 2.2, FR-113 AC 1, FR-119).</summary>
#pragma warning disable CA1001 // the factory and the issuer are disposed by IAsyncLifetime
public sealed class HubAuthenticationTests : IAsyncLifetime
{
    private readonly TestTokenIssuer _tokens = new();
    private readonly GatewayFactory _factory;

    public HubAuthenticationTests() => _factory = new GatewayFactory { Tokens = _tokens };

    public Task InitializeAsync()
    {
        _ = _factory.Server; // starts the host and its consumers
        return Task.CompletedTask;
    }

    public async Task DisposeAsync()
    {
        await _factory.DisposeAsync();
        _tokens.Dispose();
    }

    private async Task<(Guid User, string Token)> UserAsync(string[]? roles = null, long version = 1)
    {
        var user = Guid.NewGuid();
        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-roles-changed.v1", user, version, roles: roles);
        return (user, _tokens.User(user));
    }

    private static async Task WaitAsync(Func<bool> condition, string what)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(10);
        while (!condition())
        {
            Assert.True(DateTime.UtcNow < deadline, $"{what} did not happen within 10 seconds");
            await Task.Delay(25);
        }
    }

    [Fact]
    public async Task A_connection_without_a_valid_token_is_refused()
    {
        await using var none = _factory.ConnectWithToken(null);
        await using var garbage = _factory.ConnectWithToken("not-a-token");
        await using var expired = _factory.ConnectWithToken(_tokens.User(Guid.NewGuid(), TimeSpan.FromMinutes(-5)));
        await using var foreign = _factory.ConnectWithToken(new TestTokenIssuer().User(Guid.NewGuid()));

        await Assert.ThrowsAnyAsync<Exception>(() => none.StartAsync());
        await Assert.ThrowsAnyAsync<Exception>(() => garbage.StartAsync());
        await Assert.ThrowsAnyAsync<Exception>(() => expired.StartAsync());
        await Assert.ThrowsAnyAsync<Exception>(() => foreign.StartAsync());
    }

    [Fact]
    public async Task A_casual_user_cannot_subscribe_and_a_c2_operator_can_subscribe_to_every_existing_incident()
    {
        var (_, casualToken) = await UserAsync();
        var (_, operatorToken) = await UserAsync(["c2-operator"]);
        var first = Guid.NewGuid();
        var second = Guid.NewGuid();
        await _factory.KnowAsync(first);
        await _factory.KnowAsync(second);
        await using var casual = _factory.ConnectWithToken(casualToken);
        await using var viewer = _factory.ConnectWithToken(operatorToken);
        await casual.StartAsync();
        await viewer.StartAsync();

        var denied = await Assert.ThrowsAsync<HubException>(() => casual.InvokeAsync<JsonElement>("subscribeIncident", first));
        var a = await viewer.InvokeAsync<JsonElement>("subscribeIncident", first);
        var b = await viewer.InvokeAsync<JsonElement>("subscribeIncident", second);

        Assert.Contains("auth.capability-missing", denied.Message, StringComparison.Ordinal);
        Assert.True(ContractSchemas.Validate("c2", "SubscribeIncidentResult", a.GetRawText()).IsValid);
        Assert.True(ContractSchemas.Validate("c2", "SubscribeIncidentResult", b.GetRawText()).IsValid);
    }

    [Fact]
    public async Task A_role_assigned_while_the_connection_is_open_applies_to_the_next_call_on_the_same_connection()
    {
        var (user, token) = await UserAsync();
        var incident = Guid.NewGuid();
        await _factory.KnowAsync(incident);
        await using var connection = _factory.ConnectWithToken(token);
        await connection.StartAsync();
        await Assert.ThrowsAsync<HubException>(() => connection.InvokeAsync<JsonElement>("subscribeIncident", incident));

        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-roles-changed.v1", user, 2, roles: ["c2-operator"]);

        var result = await connection.InvokeAsync<JsonElement>("subscribeIncident", incident);
        Assert.True(ContractSchemas.Validate("c2", "SubscribeIncidentResult", result.GetRawText()).IsValid);
    }

    [Fact]
    public async Task An_incident_that_arrives_just_after_the_subscription_is_waited_for()
    {
        var (_, token) = await UserAsync(["c2-operator"]);
        var incident = Guid.NewGuid();
        await using var viewer = _factory.ConnectWithToken(token);
        await viewer.StartAsync();

        var subscribing = viewer.InvokeAsync<JsonElement>("subscribeIncident", incident);
        await Task.Delay(300);
        await _factory.KnowAsync(incident);

        Assert.True(ContractSchemas.Validate("c2", "SubscribeIncidentResult", (await subscribing).GetRawText()).IsValid);
    }

    [Fact]
    public async Task An_incident_that_does_not_exist_is_refused_with_its_reason_code()
    {
        var (_, token) = await UserAsync(["c2-operator"]);
        await using var viewer = _factory.ConnectWithToken(token);
        await viewer.StartAsync();

        var error = await Assert.ThrowsAsync<HubException>(() => viewer.InvokeAsync<JsonElement>("subscribeIncident", Guid.NewGuid()));

        Assert.Contains("incident.not-found", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Blocking_closes_every_connection_of_that_user_with_session_revoked_and_nobody_else_is_affected()
    {
        var (victim, victimToken) = await UserAsync(["c2-operator"]);
        var (_, otherToken) = await UserAsync(["c2-operator"]);
        await using var one = _factory.ConnectWithToken(victimToken);
        await using var two = _factory.ConnectWithToken(victimToken);
        await using var bystander = _factory.ConnectWithToken(otherToken);
        var errors = new List<Exception?>();
        one.Closed += e => { lock (errors) { errors.Add(e); } return Task.CompletedTask; };
        two.Closed += e => { lock (errors) { errors.Add(e); } return Task.CompletedTask; };
        await one.StartAsync();
        await two.StartAsync();
        await bystander.StartAsync();

        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-blocked.v1", victim, 2, status: "blocked", roles: ["c2-operator"]);

        await WaitAsync(() => { lock (errors) { return errors.Count == 2; } }, "closing both connections");
        lock (errors)
        {
            Assert.All(errors, e => Assert.Contains("session.revoked", e?.Message, StringComparison.Ordinal));
        }

        Assert.Equal(HubConnectionState.Connected, bystander.State);
        var incident = Guid.NewGuid();
        await _factory.KnowAsync(incident);
        await bystander.InvokeAsync<JsonElement>("subscribeIncident", incident);
    }

    [Fact]
    public async Task A_blocked_user_cannot_connect_again_and_unblocking_allows_it()
    {
        var (user, token) = await UserAsync(["c2-operator"]);
        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-blocked.v1", user, 2, status: "blocked", roles: ["c2-operator"]);
        await using var refused = _factory.ConnectWithToken(token);

        await Assert.ThrowsAnyAsync<Exception>(() => refused.StartAsync());

        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-unblocked.v1", user, 3, roles: ["c2-operator"]);
        await using var allowed = _factory.ConnectWithToken(token);
        await allowed.StartAsync();
        Assert.Equal(HubConnectionState.Connected, allowed.State);
    }

    [Fact]
    public async Task An_unrelated_change_of_a_user_who_never_held_c2_view_keeps_the_connection()
    {
        var (user, token) = await UserAsync();
        await using var connection = _factory.ConnectWithToken(token);
        await connection.StartAsync();

        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-qualifications-changed.v1", user, 2);
        await Task.Delay(300);

        Assert.Equal(HubConnectionState.Connected, connection.State);
    }

    [Fact]
    public async Task Losing_the_c2_role_closes_the_connections_and_gaining_another_role_does_not()
    {
        var (user, token) = await UserAsync(["c2-operator"]);
        await using var connection = _factory.ConnectWithToken(token);
        await connection.StartAsync();

        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-roles-changed.v1", user, 2, roles: ["c2-operator", "incident-commander"]);
        await Task.Delay(300);
        Assert.Equal(HubConnectionState.Connected, connection.State);

        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-roles-changed.v1", user, 3, roles: []);

        await WaitAsync(() => connection.State == HubConnectionState.Disconnected, "closing after the role was revoked");
    }
}
