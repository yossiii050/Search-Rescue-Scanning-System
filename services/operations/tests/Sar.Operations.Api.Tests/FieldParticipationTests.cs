using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Npgsql;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

[Collection("infrastructure")]
public sealed class FieldParticipationTests(InfrastructureFixture infra)
{
    [Fact]
    public async Task Field_join_is_owned_idempotent_and_uses_identity_trust_level()
    {
        using var tokens = new TestTokenIssuer();
        var extra = TestTokenIssuer.Settings;
        extra["Sar:Authorization:Development:Enabled"] = "true";
        extra["Sar:Authorization:IdentityConsumer:Durable"] = "field-" + Guid.NewGuid().ToString("N")[..12];
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: extra);
        factory.Tokens = tokens;
        var incident = await OpenAsync(factory);
        var owner = Guid.NewGuid();
        var stranger = Guid.NewGuid();
        await SeedUserAsync(factory, owner, ["trained", "medical-sensitive"]);
        await SeedUserAsync(factory, stranger, []);

        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(owner));
        var requestId = Guid.NewGuid();
        using var first = await client.PostAsync($"/v1/incidents/{incident:D}/participations", Json($$"""{"requestId":"{{requestId}}","dataNoticeAcceptedAt":"2026-12-07T12:00:00Z"}"""));
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        var participation = JsonDocument.Parse(await first.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("joined", participation.GetProperty("state").GetString());
        Assert.False(participation.GetProperty("isSimulated").GetBoolean());
        Assert.DoesNotContain("medical-sensitive", participation.GetProperty("qualifications").EnumerateArray().Select(code => code.GetString()));
        var participationId = participation.GetProperty("participationId").GetGuid();

        using var replay = await client.PostAsync($"/v1/incidents/{incident:D}/participations", Json($$"""{"requestId":"{{requestId}}","dataNoticeAcceptedAt":"2026-12-07T12:00:00Z"}"""));
        Assert.Equal(HttpStatusCode.OK, replay.StatusCode);
        Assert.Equal(participationId, JsonDocument.Parse(await replay.Content.ReadAsStringAsync()).RootElement.GetProperty("participationId").GetGuid());

        using var ownedView = await client.GetAsync($"/v1/field/participations/{participationId:D}");
        Assert.Equal(HttpStatusCode.OK, ownedView.StatusCode);
        using var stateChange = await client.PostAsync($"/v1/participations/{participationId:D}/state", Json("""{"targetState":"scanning","expectedVersion":1}"""));
        Assert.Equal(HttpStatusCode.OK, stateChange.StatusCode);

        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(stranger));
        using var hidden = await client.GetAsync($"/v1/field/participations/{participationId:D}");
        Assert.Equal(HttpStatusCode.NotFound, hidden.StatusCode);
        using var forbiddenChange = await client.PostAsync($"/v1/participations/{participationId:D}/state", Json("""{"targetState":"paused","expectedVersion":2}"""));
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenChange.StatusCode);

        var secondIncident = await OpenAsync(factory);
        using var casualJoin = await client.PostAsync($"/v1/incidents/{secondIncident:D}/participations", Json($$"""{"requestId":"{{Guid.NewGuid()}}","dataNoticeAcceptedAt":"2026-12-07T12:00:00Z"}"""));
        Assert.Equal(HttpStatusCode.Created, casualJoin.StatusCode);
        Assert.Equal("pending-approval", JsonDocument.Parse(await casualJoin.Content.ReadAsStringAsync()).RootElement.GetProperty("state").GetString());
    }

    [Fact]
    public async Task Join_accepts_a_device_clock_slightly_ahead_but_rejects_a_far_future_data_notice_time()
    {
        using var tokens = new TestTokenIssuer();
        var extra = TestTokenIssuer.Settings;
        extra["Sar:Authorization:Development:Enabled"] = "true";
        extra["Sar:Authorization:IdentityConsumer:Durable"] = "field-" + Guid.NewGuid().ToString("N")[..12];
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: extra);
        factory.Tokens = tokens;
        var incident = await OpenAsync(factory);
        var skewed = Guid.NewGuid();
        var wrong = Guid.NewGuid();
        await SeedUserAsync(factory, skewed, ["trained"]);
        await SeedUserAsync(factory, wrong, ["trained"]);

        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(wrong));
        var farFuture = DateTimeOffset.UtcNow.AddHours(1).ToString("O");
        using var rejected = await client.PostAsync($"/v1/incidents/{incident:D}/participations", Json($$"""{"requestId":"{{Guid.NewGuid()}}","dataNoticeAcceptedAt":"{{farFuture}}"}"""));
        Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);

        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(skewed));
        var slightlyAhead = DateTimeOffset.UtcNow.AddMinutes(2).ToString("O");
        using var accepted = await client.PostAsync($"/v1/incidents/{incident:D}/participations", Json($$"""{"requestId":"{{Guid.NewGuid()}}","dataNoticeAcceptedAt":"{{slightlyAhead}}"}"""));
        Assert.Equal(HttpStatusCode.Created, accepted.StatusCode);
    }

    private static async Task<Guid> OpenAsync(OperationsFactory factory)
    {
        using var client = factory.ClientFor("ic");
        using var response = await client.PostAsync("/v1/incidents", Json("""{"name":"Field","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("incidentId").GetGuid();
    }

    private static async Task SeedUserAsync(OperationsFactory factory, Guid userId, string[] qualifications)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("INSERT INTO identity_users (user_id, version, status, global_roles, qualification_codes, display_name) VALUES (@id, 1, 'active', ARRAY[]::text[], @qualifications, @name)", connection);
        command.Parameters.AddWithValue("id", userId);
        command.Parameters.AddWithValue("qualifications", qualifications);
        command.Parameters.AddWithValue("name", "Field user");
        await command.ExecuteNonQueryAsync();
    }

    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");
}
