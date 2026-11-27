using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Sar.Authorization.Identity;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

/// <summary><c>changedBy</c> is the token <c>sub</c> of a user and <c>client:&lt;clientId&gt;</c> of a service client (D11, ICD-005 section 1.8).</summary>
[Collection("infrastructure")]
[Trait("Category", "Integration")]
public sealed class ChangedByTests(InfrastructureFixture infra)
{
    private static StringContent Json(string text) => new(text, Encoding.UTF8, "application/json");

    private static async Task<JsonElement> ReadAsync(HttpResponseMessage response) => JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    private async Task<string> ChangedByOfStaleConflictAsync(string token, Func<OperationsFactory, Task> prepare)
    {
        using var tokens = new TestTokenIssuer();
        var extra = TestTokenIssuer.Settings;
        extra["Sar:Authorization:Development:Enabled"] = "false";
        extra["Sar:Authorization:IdentityConsumer:Durable"] = "test-" + Guid.NewGuid().ToString("N")[..12];
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: extra);
        factory.Tokens = tokens;
        await prepare(factory);
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", token == "client" ? tokens.Client("simulator") : token);
        return await RunAsync(client);
    }

    private static async Task<string> RunAsync(HttpClient client)
    {
        using var open = await client.PostAsync("/v1/incidents", Json("""{"name":"Exercise","primaryReferencePoint":{"lat":31.01,"lon":34.95}}"""));
        Assert.Equal(HttpStatusCode.Created, open.StatusCode);
        var id = (await ReadAsync(open)).GetProperty("incidentId").GetGuid();
        using var change = await client.PutAsync($"/v1/incidents/{id}/coverage-settings", Json("""{"settings":{"sweepWidthM":40},"expectedVersion":1}"""));
        Assert.Equal(HttpStatusCode.OK, change.StatusCode);
        using var stale = await client.PutAsync($"/v1/incidents/{id}/coverage-settings", Json("""{"settings":{"sweepWidthM":50},"expectedVersion":1}"""));
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        return (await ReadAsync(stale)).GetProperty("data").GetProperty("changedBy").GetString()!;
    }

    [Fact]
    public async Task A_service_client_is_recorded_as_client_colon_its_id()
    {
        Assert.Equal("client:simulator", await ChangedByOfStaleConflictAsync("client", _ => Task.CompletedTask));
    }

    [Fact]
    public async Task A_user_is_recorded_by_the_token_sub()
    {
        using var tokens = new TestTokenIssuer();
        var user = Guid.NewGuid();
        var extra = TestTokenIssuer.Settings;
        extra["Sar:Authorization:Development:Enabled"] = "false";
        extra["Sar:Authorization:IdentityConsumer:Durable"] = "test-" + Guid.NewGuid().ToString("N")[..12];
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: extra);
        factory.Tokens = tokens;
        using var client = factory.CreateClient();
        await factory.Services.GetRequiredService<IIdentityStore>().ApplyAsync(new UserAuthState(user, 1, "active", ["incident-commander"], [], "Dana"), default);
        client.DefaultRequestHeaders.Authorization = new("Bearer", tokens.User(user));

        Assert.Equal(user.ToString(), await RunAsync(client));
    }
}
