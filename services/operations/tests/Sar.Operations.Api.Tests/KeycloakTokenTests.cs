using Sar.Testing;

namespace Sar.Operations.Api.Tests;

[CollectionDefinition("keycloak")]
public sealed class KeycloakTestGroup : ICollectionFixture<InfrastructureFixture>, ICollectionFixture<KeycloakFixture>;

/// <summary>Access tokens of the real Keycloak realm <c>sar</c> are validated and the identity read model decides (S4-09 AC 2).</summary>
[Collection("keycloak")]
[Trait("Category", "Integration")]
public sealed class KeycloakTokenTests(InfrastructureFixture infra, KeycloakFixture keycloak)
{
    private async Task<OperationsFactory> StartAsync()
    {
        var extra = new Dictionary<string, string?>
        {
            ["Sar:Authorization:Bearer:Authority"] = keycloak.Issuer,
            ["Sar:Authorization:Bearer:RequireHttpsMetadata"] = "false",
            ["Sar:Authorization:Development:Enabled"] = "false",
            ["Sar:Authorization:IdentityConsumer:Durable"] = "test-" + Guid.NewGuid().ToString("N")[..12],
        };
        return await OperationsFactory.CreateAsync(infra, extra: extra);
    }

    [Fact]
    public async Task A_realm_user_has_no_capability_until_identity_publishes_a_role_and_loses_it_when_blocked()
    {
        await using var factory = await StartAsync();
        using var client = factory.CreateClient();
        var user = await keycloak.CreateUserAsync();
        client.DefaultRequestHeaders.Authorization = new("Bearer", await keycloak.UserTokenAsync(user));
        Assert.Equal(System.Net.HttpStatusCode.Forbidden, (await client.GetAsync("/v1/c2/incidents/00000000-0000-0000-0000-0000000000a1/operations-snapshot")).StatusCode);

        await IdentityEventPublisher.PublishUserAsync(infra.NatsUrl, user.Id, 1, roles: ["c2-operator"]);
        await Eventually(async () => (await client.GetAsync("/v1/c2/incidents/00000000-0000-0000-0000-0000000000a1/operations-snapshot")).StatusCode != System.Net.HttpStatusCode.Forbidden);

        await IdentityEventPublisher.PublishUserAsync(infra.NatsUrl, user.Id, 2, status: "blocked", roles: ["c2-operator"]);
        await Eventually(async () => (await client.GetAsync("/v1/c2/incidents/00000000-0000-0000-0000-0000000000a1/operations-snapshot")).StatusCode == System.Net.HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task A_client_credentials_token_of_the_simulator_realm_client_is_a_service_client_and_may_open_an_exercise_incident()
    {
        await using var factory = await StartAsync();
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", await keycloak.SimulatorTokenAsync());

        var response = await client.PostAsync("/v1/incidents", new StringContent("""{"name":"Exercise","primaryReferencePoint":{"lat":31.01,"lon":34.95}}""", System.Text.Encoding.UTF8, "application/json"));

        Assert.Equal(System.Net.HttpStatusCode.Created, response.StatusCode);
    }

    private static async Task Eventually(Func<Task<bool>> condition)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(10);
        while (!await condition())
        {
            Assert.True(DateTime.UtcNow < deadline, "the change did not show within 10 seconds");
            await Task.Delay(100);
        }
    }
}
