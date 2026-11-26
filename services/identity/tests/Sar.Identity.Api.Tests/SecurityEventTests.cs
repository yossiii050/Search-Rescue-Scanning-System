using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Sar.Identity.Application;
using Sar.Testing;

namespace Sar.Identity.Api.Tests;

/// <summary>The security event log of Keycloak login events and session revocations (S4-08, NFR-605, NFR-602).</summary>
[Collection("infrastructure")]
[Trait("Category", "Integration")]
public sealed class SecurityEventTests(InfrastructureFixture infra, KeycloakFixture keycloak)
{
    private const string WrongPassword = "Definitely-Wrong-Pass-1";

    private async Task<(KeycloakFixture.TestUser User, HttpClient Client)> PersonAsync(IdentityFactory factory, params string[] roles)
    {
        var user = await keycloak.CreateUserAsync();
        var client = factory.ClientWithToken(await keycloak.UserTokenAsync(user));
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/v1/me")).StatusCode);
        if (roles.Length > 0)
        {
            await using var db = await Database.OpenAsync(factory.ConnectionString);
            await db.SetRolesAsync(user.Id, roles);
        }

        return (user, client);
    }

    private static async Task<int> PullAsync(IdentityFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<SecurityEventPuller>().RunAsync(CancellationToken.None);
    }

    private static async Task<JsonElement> JsonAsync(HttpResponseMessage response) => JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    private static async Task<List<JsonElement>> EventsAsync(HttpClient admin, Guid user, string? kind = null)
    {
        var page = await JsonAsync(await admin.GetAsync($"/v1/security-events?userId={user}&limit=200" + (kind is null ? string.Empty : $"&kind={kind}")));
        return [.. page.GetProperty("items").EnumerateArray()];
    }

    [Fact]
    public async Task A_successful_login_a_failed_login_a_lockout_and_a_revocation_each_produce_a_record_with_time_user_and_source()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        var (adminUser, admin) = await PersonAsync(factory, "system-administrator");
        var (member, _) = await PersonAsync(factory);
        await keycloak.PasswordGrantAsync(member.Username, member.Password);
        await keycloak.PasswordGrantAsync(member.Username, WrongPassword);
        for (var i = 0; i < 7; i++)
        {
            await keycloak.PasswordGrantAsync(member.Username, WrongPassword);
        }

        var version = (await JsonAsync(await admin.GetAsync($"/v1/users/{member.Id}"))).GetProperty("version").GetInt64();
        // The account is locked by the failures, so the administrator blocks it afterwards.
        Assert.Equal(HttpStatusCode.OK, (await admin.PostAsJsonAsync($"/v1/users/{member.Id}/block", new { expectedVersion = version })).StatusCode);

        var added = await PullAsync(factory);

        Assert.True(added > 0);
        var events = await EventsAsync(admin, member.Id);
        foreach (var kind in new[] { "login-succeeded", "login-failed", "login-locked", "session-revoked" })
        {
            Assert.Contains(events, e => e.GetProperty("kind").GetString() == kind);
        }

        var failed = events.First(e => e.GetProperty("kind").GetString() == "login-failed" && e.GetProperty("reasonCode").GetString() == "login.invalid-credentials");
        Assert.Equal("login.invalid-credentials", failed.GetProperty("reasonCode").GetString());
        Assert.Equal("field-test", failed.GetProperty("clientId").GetString());
        Assert.False(string.IsNullOrEmpty(failed.GetProperty("sourceAddress").GetString()));
        Assert.True(DateTimeOffset.UtcNow - failed.GetProperty("time").GetDateTimeOffset() < TimeSpan.FromMinutes(5));
        var revoked = events.Single(e => e.GetProperty("kind").GetString() == "session-revoked");
        Assert.Equal("user.blocked", revoked.GetProperty("reasonCode").GetString());
        Assert.NotEqual(Guid.Empty, adminUser.Id); // the administrator exists only to read the log
    }

    [Fact]
    public async Task Reading_the_same_events_again_stores_nothing_new()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        var (member, _) = await PersonAsync(factory);
        await keycloak.PasswordGrantAsync(member.Username, member.Password);
        await PullAsync(factory);
        await using var db = await Database.OpenAsync(factory.ConnectionString);
        var before = await db.ScalarAsync("SELECT count(*) FROM security_events");

        var again = await PullAsync(factory);

        Assert.Equal(0, again);
        Assert.Equal(before, await db.ScalarAsync("SELECT count(*) FROM security_events"));
    }

    [Fact]
    public async Task No_credential_token_or_login_name_is_stored_or_logged()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        var (member, _) = await PersonAsync(factory);
        var grant = await keycloak.PasswordGrantAsync(member.Username, member.Password);
        await keycloak.PasswordGrantAsync(member.Username, WrongPassword);
        await PullAsync(factory);

        await using var db = await Database.OpenAsync(factory.ConnectionString);
        var accessToken = grant.Body.GetProperty("access_token").GetString()!;

        Assert.Equal(0, await db.ScalarAsync($"SELECT count(*) FROM security_events WHERE security_events::text ILIKE '%{member.Username}%' OR security_events::text ILIKE '%{WrongPassword}%' OR security_events::text ILIKE '%{member.Password}%' OR security_events::text ILIKE '%{accessToken.Split('.')[1][10..50]}%'"));
        var payload = accessToken.Split('.')[1][10..50];
        var refreshToken = grant.Body.GetProperty("refresh_token").GetString()!.Split('.')[1][10..50];
        Assert.DoesNotContain(factory.Logs, line => line.Contains(WrongPassword, StringComparison.Ordinal)
            || line.Contains(member.Password, StringComparison.Ordinal)
            || line.Contains(member.Username, StringComparison.Ordinal)
            || line.Contains(payload, StringComparison.Ordinal)
            || line.Contains(refreshToken, StringComparison.Ordinal));
    }

    [Fact]
    public async Task When_Keycloak_is_unreachable_pulling_fails_and_resumes_without_loss_after_recovery()
    {
        var connection = await infra.CreateDatabaseAsync();
        await using var working = await IdentityFactory.CreateAsync(infra, keycloak, connection);
        var (member, _) = await PersonAsync(working);
        await keycloak.PasswordGrantAsync(member.Username, member.Password);
        await PullAsync(working);
        await using var db = await Database.OpenAsync(connection);
        var checkpoint = await db.ScalarAsync("SELECT extract(epoch FROM value)::bigint FROM checkpoints WHERE name = 'security-events-pulled-until'");

        // Events happen while identity cannot reach Keycloak.
        await keycloak.PasswordGrantAsync(member.Username, WrongPassword);
        await using (var degraded = await IdentityFactory.CreateAsync(infra, keycloak, connection, new() { ["Sar:Identity:Keycloak:BaseUrl"] = "http://127.0.0.1:1/auth", ["Sar:Identity:Keycloak:Timeout"] = "00:00:02" }))
        {
            await Assert.ThrowsAsync<KeycloakUnavailableException>(() => PullAsync(degraded));
        }

        Assert.Equal(checkpoint, await db.ScalarAsync("SELECT extract(epoch FROM value)::bigint FROM checkpoints WHERE name = 'security-events-pulled-until'"));
        await PullAsync(working);
        Assert.True(await db.ScalarAsync($"SELECT count(*) FROM security_events WHERE user_id = '{member.Id}' AND kind = 'login-failed'") >= 1);
    }

    [Fact]
    public async Task The_background_job_pulls_without_being_asked()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak, extra: new()
        {
            ["Sar:Identity:SecurityEvents:Enabled"] = "true",
            ["Sar:Identity:SecurityEvents:Interval"] = "00:00:01",
        });
        _ = factory.Server;
        var user = await keycloak.CreateUserAsync();
        await keycloak.UserTokenAsync(user);

        var found = false;
        for (var i = 0; i < 100 && !found; i++)
        {
            await using var db = await Database.OpenAsync(factory.ConnectionString);
            found = await db.ScalarAsync($"SELECT count(*) FROM security_events WHERE user_id = '{user.Id}' AND kind = 'login-succeeded'") == 1;
            await Task.Delay(200);
        }

        Assert.True(found, "the periodic job did not store the login");
    }

    [Fact]
    public async Task The_log_is_filtered_and_paged_validated_against_the_contract_and_readable_only_with_audit_view()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        var (_, admin) = await PersonAsync(factory, "system-administrator");
        var (member, memberClient) = await PersonAsync(factory);
        for (var i = 0; i < 3; i++)
        {
            await keycloak.PasswordGrantAsync(member.Username, WrongPassword);
        }

        await PullAsync(factory);

        var page = await JsonAsync(await admin.GetAsync($"/v1/security-events?userId={member.Id}&kind=login-failed&limit=2"));
        Assert.True(ContractSchemas.Validate("identity", "SecurityEventPage", page.GetRawText()).IsValid);
        Assert.Equal(2, page.GetProperty("items").GetArrayLength());
        var next = await JsonAsync(await admin.GetAsync($"/v1/security-events?userId={member.Id}&kind=login-failed&limit=2&cursor={Uri.EscapeDataString(page.GetProperty("nextCursor").GetString()!)}"));
        Assert.Equal(1, next.GetProperty("items").GetArrayLength());
        var future = Uri.EscapeDataString(DateTimeOffset.UtcNow.AddHours(1).ToString("O"));
        Assert.Empty((await JsonAsync(await admin.GetAsync($"/v1/security-events?userId={member.Id}&from={future}"))).GetProperty("items").EnumerateArray());
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.GetAsync("/v1/security-events?userId=nope")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.GetAsync("/v1/security-events?cursor=garbage")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await memberClient.GetAsync("/v1/security-events")).StatusCode);
        using var anonymous = factory.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/v1/security-events")).StatusCode);
        foreach (var method in new[] { HttpMethod.Put, HttpMethod.Delete, HttpMethod.Patch, HttpMethod.Post })
        {
            var response = await admin.SendAsync(new HttpRequestMessage(method, "/v1/security-events") { Content = JsonContent.Create(new { }) });
            Assert.True(response.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.MethodNotAllowed, $"{method} answered {response.StatusCode}");
        }
    }
}
