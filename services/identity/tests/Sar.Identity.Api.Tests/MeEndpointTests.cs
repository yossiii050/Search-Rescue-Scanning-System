using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Sar.Authorization.Identity;
using Sar.Messaging;
using Sar.Testing;

namespace Sar.Identity.Api.Tests;

/// <summary><c>GET /v1/me</c> with real Keycloak tokens, a real database and a real bus (S4-05 AC 1, 2, 4, 5).</summary>
[Collection("infrastructure")]
[Trait("Category", "Integration")]
public sealed class MeEndpointTests(InfrastructureFixture infra, KeycloakFixture keycloak)
{
    private static async Task<JsonElement> JsonAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    [Fact]
    public async Task A_newly_registered_user_is_provisioned_as_casual_with_no_roles_and_the_event_is_published()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        await using var tap = new EventTap(infra.NatsUrl);
        var user = await keycloak.CreateUserAsync(displayName: "Dana Levi", phone: "+972521112233");
        using var client = factory.ClientWithToken(await keycloak.UserTokenAsync(user));

        var response = await client.GetAsync("/v1/me");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        var validation = ContractSchemas.Validate("identity", "Me", body);
        Assert.True(validation.IsValid, string.Join("; ", validation.Errors));
        var me = JsonDocument.Parse(body).RootElement;
        Assert.Equal(user.Id, me.GetProperty("user").GetProperty("userId").GetGuid());
        Assert.Equal("Dana Levi", me.GetProperty("user").GetProperty("displayName").GetString());
        Assert.Equal("+972521112233", me.GetProperty("user").GetProperty("phone").GetString());
        Assert.Equal("active", me.GetProperty("user").GetProperty("status").GetString());
        Assert.Equal("casual", me.GetProperty("user").GetProperty("trustLevel").GetString());
        Assert.Empty(me.GetProperty("user").GetProperty("globalRoles").EnumerateArray());
        Assert.Empty(me.GetProperty("user").GetProperty("qualifications").EnumerateArray());
        Assert.Equal(1, me.GetProperty("user").GetProperty("version").GetInt64());
        Assert.DoesNotContain(me.GetProperty("capabilities").EnumerateArray(), c => c.GetProperty("capability").GetString() == "users.roles.manage");

        var published = await tap.WaitAsync(user.Id, "sar.identity.user-provisioned.v1");
        Assert.Equal("identity", published.Source);
        var envelopeJson = JsonSerializer.Serialize(published, EventEnvelope.Json);
        var envelopeValidation = ContractSchemas.Validate("identity", "IdentityEventEnvelope", envelopeJson);
        Assert.True(envelopeValidation.IsValid, string.Join("; ", envelopeValidation.Errors));
        var stateValidation = ContractSchemas.Validate("identity", "UserAuthState", published.Data.GetRawText());
        Assert.True(stateValidation.IsValid, string.Join("; ", stateValidation.Errors));
        Assert.Equal("casual", published.Data.GetProperty("trustLevel").GetString());
        Assert.Empty(published.Data.GetProperty("globalRoles").EnumerateArray());
    }

    [Fact]
    public async Task Repeated_and_concurrent_first_calls_provision_the_user_once()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        await using var tap = new EventTap(infra.NatsUrl);
        var user = await keycloak.CreateUserAsync();
        var token = await keycloak.UserTokenAsync(user);

        var responses = await Task.WhenAll(Enumerable.Range(0, 10).Select(async _ =>
        {
            using var client = factory.ClientWithToken(token);
            return (await client.GetAsync("/v1/me")).StatusCode;
        }));
        using var again = factory.ClientWithToken(token);
        var last = await JsonAsync(await again.GetAsync("/v1/me"));

        Assert.All(responses, s => Assert.Equal(HttpStatusCode.OK, s));
        Assert.Equal(1, last.GetProperty("user").GetProperty("version").GetInt64());
        await tap.WaitAsync(user.Id, "sar.identity.user-provisioned.v1");
        await Task.Delay(1000);
        Assert.Single(tap.Of(user.Id));
    }

    [Fact]
    public async Task A_request_without_a_token_or_with_a_bad_token_is_rejected_with_a_reason_code()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        using var anonymous = factory.CreateClient();

        var none = await anonymous.GetAsync("/v1/me");
        using var bad = factory.ClientWithToken("not-a-token");
        var invalid = await bad.GetAsync("/v1/me");

        Assert.Equal(HttpStatusCode.Unauthorized, none.StatusCode);
        Assert.Equal("auth.unauthenticated", (await JsonAsync(none)).GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.Unauthorized, invalid.StatusCode);
        Assert.Equal("auth.unauthenticated", (await JsonAsync(invalid)).GetProperty("reasonCode").GetString());
    }

    [Fact]
    public async Task A_service_client_token_has_no_profile_and_nothing_is_provisioned()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        using var client = factory.ClientWithToken(await keycloak.SimulatorTokenAsync());

        var response = await client.GetAsync("/v1/me");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Equal("user.not-found", (await JsonAsync(response)).GetProperty("reasonCode").GetString());
        await using var db = await Database.OpenAsync(factory.ConnectionString);
        Assert.Equal(0, await db.CountUsersAsync());
    }

    [Fact]
    public async Task A_provisioned_user_still_gets_me_when_Keycloak_is_unreachable_and_a_new_user_gets_503()
    {
        var connection = await infra.CreateDatabaseAsync();
        var known = await keycloak.CreateUserAsync();
        var fresh = await keycloak.CreateUserAsync();
        var knownToken = await keycloak.UserTokenAsync(known);
        var freshToken = await keycloak.UserTokenAsync(fresh);
        await using (var working = await IdentityFactory.CreateAsync(infra, keycloak, connection))
        {
            using var first = working.ClientWithToken(knownToken);
            Assert.Equal(HttpStatusCode.OK, (await first.GetAsync("/v1/me")).StatusCode);
        }

        // The tokens still validate against the real issuer; only the admin API is unreachable.
        await using var degraded = await IdentityFactory.CreateAsync(infra, keycloak, connection, new()
        {
            ["Sar:Identity:Keycloak:BaseUrl"] = "http://127.0.0.1:1/auth",
            ["Sar:Identity:Keycloak:Timeout"] = "00:00:02",
        });
        using var knownClient = degraded.ClientWithToken(knownToken);
        using var freshClient = degraded.ClientWithToken(freshToken);

        var served = await knownClient.GetAsync("/v1/me");
        var unavailable = await freshClient.GetAsync("/v1/me");

        Assert.Equal(HttpStatusCode.OK, served.StatusCode);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, unavailable.StatusCode);
        Assert.Equal("identity.keycloak-unavailable", (await JsonAsync(unavailable)).GetProperty("reasonCode").GetString());
        await using var db = await Database.OpenAsync(connection);
        Assert.Equal(1, await db.CountUsersAsync());
    }

    [Fact]
    public async Task A_blocked_profile_is_refused_with_a_reason_code()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        var user = await keycloak.CreateUserAsync();
        var token = await keycloak.UserTokenAsync(user);
        using var client = factory.ClientWithToken(token);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/v1/me")).StatusCode);
        await using (var db = await Database.OpenAsync(factory.ConnectionString))
        {
            await db.SetStatusAsync(user.Id, "blocked");
        }

        var response = await client.GetAsync("/v1/me");

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.Equal("auth.user-blocked", (await JsonAsync(response)).GetProperty("reasonCode").GetString());
    }

    [Fact]
    public async Task The_events_of_identity_rebuild_the_read_model_of_the_authorization_library()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        await using var tap = new EventTap(infra.NatsUrl);
        var user = await keycloak.CreateUserAsync();
        using var client = factory.ClientWithToken(await keycloak.UserTokenAsync(user));
        await client.GetAsync("/v1/me");
        var provisioned = await tap.WaitAsync(user.Id, "sar.identity.user-provisioned.v1");
        var store = new InMemoryIdentityStore();
        var applier = new IdentityEventApplier(store, Microsoft.Extensions.Logging.Abstractions.NullLogger<IdentityEventApplier>.Instance);

        await applier.HandleAsync(provisioned, CancellationToken.None);

        var state = await store.GetAsync(user.Id, CancellationToken.None);
        Assert.NotNull(state);
        Assert.Equal(1, state.Version);
        Assert.False(state.IsBlocked);
        Assert.Equal("casual", state.TrustLevel);
        Assert.Empty(state.GlobalRoles);
    }

    [Fact]
    public async Task Health_endpoints_answer_and_a_missing_keycloak_secret_stops_startup_naming_the_key()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        using var client = factory.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health/live")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health/ready")).StatusCode);

        await using var broken = await IdentityFactory.CreateAsync(infra, keycloak, extra: new() { ["Sar:Identity:Keycloak:ClientSecret"] = null });
        var error = Assert.ThrowsAny<Exception>(() => broken.CreateClient());

        Assert.Contains("Sar:Identity:Keycloak:ClientSecret", error.ToString(), StringComparison.Ordinal);
    }
}
