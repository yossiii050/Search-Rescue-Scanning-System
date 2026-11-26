using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Sar.Testing;

namespace Sar.Identity.Api.Tests;

/// <summary>Block, unblock, credential reset, the administration view, and the audit trail on real infrastructure (S4-07, FR-113 to FR-115, FR-117).</summary>
[Collection("infrastructure")]
[Trait("Category", "Integration")]
public sealed class LifecycleTests(InfrastructureFixture infra, KeycloakFixture keycloak)
{
    private const string Admin = "system-administrator";
    private static readonly string[] Qualifications = ["firearm-licence", "trained"];
    private static readonly string[] C2Operator = ["c2-operator"];
    private const string NewPassword = "Brand-New-Pass-9";

    private sealed record Person(KeycloakFixture.TestUser User, HttpClient Client, string Refresh)
    {
        public Guid Id => User.Id;
    }

    private async Task<Person> PersonAsync(IdentityFactory factory, string? displayName = null, string? phone = null, params string[] roles)
    {
        var user = await keycloak.CreateUserAsync(displayName: displayName ?? "Test User", phone: phone ?? "+972501234567");
        var (_, grant) = await keycloak.PasswordGrantAsync(user.Username, user.Password);
        var client = factory.ClientWithToken(grant.GetProperty("access_token").GetString()!);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/v1/me")).StatusCode);
        if (roles.Length > 0)
        {
            await using var db = await Database.OpenAsync(factory.ConnectionString);
            await db.SetRolesAsync(user.Id, roles);
        }

        return new Person(user, client, grant.GetProperty("refresh_token").GetString()!);
    }

    private static async Task<JsonElement> JsonAsync(HttpResponseMessage response) => JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    private static async Task<long> VersionAsync(HttpClient client) => (await JsonAsync(await client.GetAsync("/v1/me"))).GetProperty("user").GetProperty("version").GetInt64();

    private static Task<HttpResponseMessage> PostAsync(HttpClient caller, Guid target, string action, long version, object? extra = null) =>
        caller.PostAsJsonAsync($"/v1/users/{target}/{action}", extra ?? new { expectedVersion = version });

    private static async Task<long> VersionOfAsync(HttpClient admin, Guid id) => (await JsonAsync(await admin.GetAsync($"/v1/users/{id}"))).GetProperty("version").GetInt64();

    [Fact]
    public async Task Blocking_ends_the_session_at_once_rejects_the_old_token_and_a_new_login_and_publishes_the_event()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        await using var tap = new EventTap(infra.NatsUrl);
        var admin = await PersonAsync(factory, roles: Admin);
        var member = await PersonAsync(factory);
        var version = await VersionOfAsync(admin.Client, member.Id);

        var response = await PostAsync(admin.Client, member.Id, "block", version);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var user = await JsonAsync(response);
        Assert.Equal("blocked", user.GetProperty("status").GetString());
        Assert.Equal(version + 1, user.GetProperty("version").GetInt64());
        Assert.Equal(HttpStatusCode.BadRequest, (await keycloak.RefreshAsync(member.Refresh)).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await keycloak.PasswordGrantAsync(member.User.Username, member.User.Password)).Status);
        var rejected = await member.Client.GetAsync("/v1/me");
        Assert.Equal(HttpStatusCode.Forbidden, rejected.StatusCode);
        Assert.Equal("auth.user-blocked", (await JsonAsync(rejected)).GetProperty("reasonCode").GetString());
        var published = await tap.WaitAsync(member.Id, "sar.identity.user-blocked.v1");
        Assert.Equal("blocked", published.Data.GetProperty("status").GetString());
        Assert.True(ContractSchemas.Validate("identity", "UserAuthState", published.Data.GetRawText()).IsValid);
        await using var db = await Database.OpenAsync(factory.ConnectionString);
        Assert.Equal(1, await db.ScalarAsync($"SELECT count(*) FROM audit_entries WHERE action = 'user.blocked' AND target_user_id = '{member.Id}' AND actor = '{admin.Id}' AND old_value->>'status' = 'active' AND new_value->>'status' = 'blocked'"));
        Assert.Equal(1, await db.ScalarAsync($"SELECT count(*) FROM security_events WHERE kind = 'session-revoked' AND user_id = '{member.Id}'"));
    }

    [Fact]
    public async Task Unblocking_restores_login_only_and_keeps_roles_and_qualifications()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        await using var tap = new EventTap(infra.NatsUrl);
        var admin = await PersonAsync(factory, roles: Admin);
        var member = await PersonAsync(factory, roles: "c2-operator");
        await PostAsync(admin.Client, member.Id, "block", await VersionOfAsync(admin.Client, member.Id));
        var blockedVersion = await VersionOfAsync(admin.Client, member.Id);

        var response = await PostAsync(admin.Client, member.Id, "unblock", blockedVersion);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var user = await JsonAsync(response);
        Assert.Equal("active", user.GetProperty("status").GetString());
        Assert.Equal(["c2-operator"], user.GetProperty("globalRoles").EnumerateArray().Select(r => r.GetString()));
        var (status, grant) = await keycloak.PasswordGrantAsync(member.User.Username, member.User.Password);
        Assert.Equal(HttpStatusCode.OK, status);
        using var again = factory.ClientWithToken(grant.GetProperty("access_token").GetString()!);
        Assert.Equal(HttpStatusCode.OK, (await again.GetAsync("/v1/me")).StatusCode);
        Assert.Equal("active", (await tap.WaitAsync(member.Id, "sar.identity.user-unblocked.v1")).Data.GetProperty("status").GetString());
        await using var db = await Database.OpenAsync(factory.ConnectionString);
        Assert.Equal(1, await db.ScalarAsync($"SELECT count(*) FROM audit_entries WHERE action = 'user.unblocked' AND target_user_id = '{member.Id}'"));
    }

    [Fact]
    public async Task A_credential_reset_rejects_the_old_password_requires_a_new_one_and_ends_the_sessions()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        var admin = await PersonAsync(factory, roles: Admin);
        var member = await PersonAsync(factory);
        var version = await VersionOfAsync(admin.Client, member.Id);

        var response = await PostAsync(admin.Client, member.Id, "credential-reset", version, new { temporaryPassword = "Temporary-Pass-7", expectedVersion = version });

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await keycloak.RefreshAsync(member.Refresh)).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await keycloak.PasswordGrantAsync(member.User.Username, member.User.Password)).Status);
        var withTemporary = await keycloak.PasswordGrantAsync(member.User.Username, "Temporary-Pass-7");
        Assert.Equal(HttpStatusCode.BadRequest, withTemporary.Status);
        Assert.Contains("not fully set up", withTemporary.Body.GetRawText(), StringComparison.Ordinal);

        // The user chooses a new password at the hosted page; the test does the same through the admin API.
        await keycloak.CompleteFirstLoginAsync(member.Id, NewPassword);
        Assert.Equal(HttpStatusCode.OK, (await keycloak.PasswordGrantAsync(member.User.Username, NewPassword)).Status);
        Assert.Equal(version, await VersionOfAsync(admin.Client, member.Id));
        await using var db = await Database.OpenAsync(factory.ConnectionString);
        Assert.Equal(1, await db.ScalarAsync($"SELECT count(*) FROM audit_entries WHERE action = 'credentials.reset' AND target_user_id = '{member.Id}' AND old_value IS NULL AND new_value IS NULL"));
        Assert.Equal(0, await db.ScalarAsync("SELECT count(*) FROM audit_entries WHERE new_value::text ILIKE '%Temporary-Pass-7%' OR old_value::text ILIKE '%Temporary-Pass-7%'"));
        Assert.DoesNotContain(factory.Logs, line => line.Contains("Temporary-Pass-7", StringComparison.Ordinal) || line.Contains(NewPassword, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Blocking_the_last_administrator_is_refused_and_Keycloak_stays_enabled()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        var only = await PersonAsync(factory, roles: Admin);
        var version = await VersionOfAsync(only.Client, only.Id);

        var response = await PostAsync(only.Client, only.Id, "block", version);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal("roles.last-admin", (await JsonAsync(response)).GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.OK, (await keycloak.PasswordGrantAsync(only.User.Username, only.User.Password)).Status);
        Assert.Equal(HttpStatusCode.OK, (await only.Client.GetAsync("/v1/me")).StatusCode);
    }

    [Fact]
    public async Task A_stale_version_a_missing_user_and_a_malformed_body_are_refused_without_a_change()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        var admin = await PersonAsync(factory, roles: Admin);
        var member = await PersonAsync(factory);
        var version = await VersionOfAsync(admin.Client, member.Id);

        var stale = await PostAsync(admin.Client, member.Id, "block", version + 4);
        var missing = await PostAsync(admin.Client, Guid.NewGuid(), "block", 1);
        var malformed = await admin.Client.PostAsync($"/v1/users/{member.Id}/block", new StringContent("{", System.Text.Encoding.UTF8, "application/json"));
        var shortPassword = await PostAsync(admin.Client, member.Id, "credential-reset", version, new { temporaryPassword = "short", expectedVersion = version });

        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(version, (await JsonAsync(stale)).GetProperty("data").GetProperty("currentVersion").GetInt64());
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, shortPassword.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await keycloak.PasswordGrantAsync(member.User.Username, member.User.Password)).Status);
        Assert.Equal(version, await VersionOfAsync(admin.Client, member.Id));
    }

    [Fact]
    public async Task When_Keycloak_is_unreachable_a_block_changes_nothing_and_answers_503()
    {
        var connection = await infra.CreateDatabaseAsync();
        await using var working = await IdentityFactory.CreateAsync(infra, keycloak, connection);
        var admin = await PersonAsync(working, roles: Admin);
        var member = await PersonAsync(working);
        var version = await VersionOfAsync(admin.Client, member.Id);
        var (_, adminGrant) = await keycloak.PasswordGrantAsync(admin.User.Username, admin.User.Password);
        await using var degraded = await IdentityFactory.CreateAsync(infra, keycloak, connection, new()
        {
            ["Sar:Identity:Keycloak:BaseUrl"] = "http://127.0.0.1:1/auth",
            ["Sar:Identity:Keycloak:Timeout"] = "00:00:02",
        });
        using var adminClient = degraded.ClientWithToken(adminGrant.GetProperty("access_token").GetString()!);

        var response = await PostAsync(adminClient, member.Id, "block", version);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("identity.keycloak-unavailable", (await JsonAsync(response)).GetProperty("reasonCode").GetString());
        Assert.Equal(version, await VersionOfAsync(admin.Client, member.Id));
        await using var db = await Database.OpenAsync(connection);
        Assert.Equal(0, await db.ScalarAsync($"SELECT count(*) FROM audit_entries WHERE target_user_id = '{member.Id}'"));
    }

    [Fact]
    public async Task Callers_without_the_capability_are_rejected_and_nothing_changes()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        var casual = await PersonAsync(factory);
        var target = await PersonAsync(factory);

        Assert.Equal(HttpStatusCode.Forbidden, (await PostAsync(casual.Client, target.Id, "block", 1)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await PostAsync(casual.Client, target.Id, "unblock", 1)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await PostAsync(casual.Client, target.Id, "credential-reset", 1, new { temporaryPassword = "Temporary-Pass-7", expectedVersion = 1 })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await casual.Client.GetAsync("/v1/users")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await casual.Client.GetAsync($"/v1/users/{target.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await casual.Client.GetAsync("/v1/audit")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await keycloak.PasswordGrantAsync(target.User.Username, target.User.Password)).Status);
    }

    [Fact]
    public async Task Search_finds_users_by_part_of_the_name_or_the_phone_case_insensitively_with_status_roles_and_qualifications()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        var admin = await PersonAsync(factory, roles: Admin);
        var tag = "Zq" + Guid.NewGuid().ToString("N")[..6];
        var phone = "+9725" + Random.Shared.Next(10000000, 99999999);
        var target = await PersonAsync(factory, displayName: $"Dana {tag}", phone: phone, roles: "c2-operator");
        var other = await PersonAsync(factory, displayName: "Somebody Else");
        await admin.Client.PutAsJsonAsync($"/v1/users/{target.Id}/qualifications", new { codes = Qualifications, expectedVersion = await VersionOfAsync(admin.Client, target.Id) });

        var byName = await JsonAsync(await admin.Client.GetAsync($"/v1/users?query={tag.ToLowerInvariant()}"));
        var byPhone = await JsonAsync(await admin.Client.GetAsync($"/v1/users?query={phone[4..10]}"));
        var blockedOnly = await JsonAsync(await admin.Client.GetAsync($"/v1/users?query={tag}&status=blocked"));

        Assert.True(ContractSchemas.Validate("identity", "UserPage", byName.GetRawText()).IsValid);
        var found = Assert.Single(byName.GetProperty("items").EnumerateArray());
        Assert.Equal(target.Id, found.GetProperty("userId").GetGuid());
        Assert.Equal("active", found.GetProperty("status").GetString());
        Assert.Equal(["c2-operator"], found.GetProperty("globalRoles").EnumerateArray().Select(r => r.GetString()));
        Assert.Contains(found.GetProperty("qualifications").EnumerateArray(), q => q.GetProperty("code").GetString() == "firearm-licence");
        Assert.Contains(byPhone.GetProperty("items").EnumerateArray(), i => i.GetProperty("userId").GetGuid() == target.Id);
        Assert.DoesNotContain(byPhone.GetProperty("items").EnumerateArray(), i => i.GetProperty("userId").GetGuid() == other.Id);
        Assert.Empty(blockedOnly.GetProperty("items").EnumerateArray());
        Assert.Equal(HttpStatusCode.OK, (await admin.Client.GetAsync($"/v1/users/{target.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await admin.Client.GetAsync($"/v1/users/{Guid.NewGuid()}")).StatusCode);
    }

    [Fact]
    public async Task Search_treats_wildcards_as_text_pages_with_a_cursor_and_refuses_bad_parameters()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        var admin = await PersonAsync(factory, roles: Admin);
        for (var i = 0; i < 3; i++)
        {
            await PersonAsync(factory, displayName: $"Pager {i}");
        }

        var first = await JsonAsync(await admin.Client.GetAsync("/v1/users?query=Pager&limit=2"));
        var cursor = first.GetProperty("nextCursor").GetString();
        var second = await JsonAsync(await admin.Client.GetAsync($"/v1/users?query=Pager&limit=2&cursor={Uri.EscapeDataString(cursor!)}"));

        Assert.Equal(2, first.GetProperty("items").GetArrayLength());
        Assert.Equal(1, second.GetProperty("items").GetArrayLength());
        Assert.False(second.TryGetProperty("nextCursor", out _));
        var all = first.GetProperty("items").EnumerateArray().Concat(second.GetProperty("items").EnumerateArray()).Select(i => i.GetProperty("userId").GetGuid()).ToList();
        Assert.Equal(3, all.Distinct().Count());
        Assert.Empty((await JsonAsync(await admin.Client.GetAsync("/v1/users?query=%25"))).GetProperty("items").EnumerateArray());
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.Client.GetAsync("/v1/users?limit=0")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.Client.GetAsync("/v1/users?limit=201")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.Client.GetAsync("/v1/users?status=weird")).StatusCode);
    }

    [Fact]
    public async Task The_audit_trail_lists_every_administrative_action_filtered_and_paged_and_cannot_be_changed_through_the_api()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        var admin = await PersonAsync(factory, roles: Admin);
        var member = await PersonAsync(factory);
        var version = await VersionOfAsync(admin.Client, member.Id);
        await admin.Client.PutAsJsonAsync($"/v1/users/{member.Id}/roles", new { roles = C2Operator, expectedVersion = version });
        await PostAsync(admin.Client, member.Id, "block", version + 1);
        await PostAsync(admin.Client, member.Id, "unblock", version + 2);
        await PostAsync(admin.Client, member.Id, "credential-reset", version + 3, new { temporaryPassword = "Temporary-Pass-7", expectedVersion = version + 3 });

        var page = await JsonAsync(await admin.Client.GetAsync($"/v1/audit?targetId={member.Id}&actorId={admin.Id}"));

        Assert.True(ContractSchemas.Validate("identity", "AuditPage", page.GetRawText()).IsValid);
        var items = page.GetProperty("items").EnumerateArray().ToList();
        Assert.Equal(["credentials.reset", "user.unblocked", "user.blocked", "roles.changed"], items.Select(i => i.GetProperty("action").GetString()));
        Assert.All(items, i =>
        {
            Assert.Equal(admin.Id.ToString("D"), i.GetProperty("actor").GetString());
            Assert.Equal(member.Id, i.GetProperty("targetUserId").GetGuid());
        });
        var roles = items.Last();
        Assert.Equal(["c2-operator"], roles.GetProperty("newValue").GetProperty("roles").EnumerateArray().Select(r => r.GetString()));
        Assert.Empty(roles.GetProperty("oldValue").GetProperty("roles").EnumerateArray());
        var firstPage = await JsonAsync(await admin.Client.GetAsync($"/v1/audit?targetId={member.Id}&limit=3"));
        var secondPage = await JsonAsync(await admin.Client.GetAsync($"/v1/audit?targetId={member.Id}&limit=3&cursor={Uri.EscapeDataString(firstPage.GetProperty("nextCursor").GetString()!)}"));
        Assert.Equal(3, firstPage.GetProperty("items").GetArrayLength());
        Assert.Equal(1, secondPage.GetProperty("items").GetArrayLength());
        var future = Uri.EscapeDataString(DateTimeOffset.UtcNow.AddHours(1).ToString("O"));
        Assert.Empty((await JsonAsync(await admin.Client.GetAsync($"/v1/audit?targetId={member.Id}&from={future}"))).GetProperty("items").EnumerateArray());
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.Client.GetAsync("/v1/audit?from=yesterday")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.Client.GetAsync("/v1/audit?targetId=nope")).StatusCode);

        // FR-115 AC 2: no verb changes or deletes an entry.
        var entry = items[0].GetProperty("entryId").GetGuid();
        foreach (var method in new[] { HttpMethod.Put, HttpMethod.Delete, HttpMethod.Patch, HttpMethod.Post })
        {
            foreach (var path in new[] { "/v1/audit", $"/v1/audit/{entry}" })
            {
                var response = await admin.Client.SendAsync(new HttpRequestMessage(method, path) { Content = JsonContent.Create(new { }) });
                Assert.True(response.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.MethodNotAllowed, $"{method} {path} answered {response.StatusCode}");
            }
        }
    }

    [Fact]
    public async Task A_caller_who_manages_qualifications_but_may_not_see_users_never_gets_sensitive_tags()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak, extra: new() { ["Sar:Authorization:Bundles:qual-only:0:Capability"] = "users.qualifications.manage" });
        var manager = await PersonAsync(factory, roles: "qual-only");
        var member = await PersonAsync(factory);
        var version = await VersionAsync(member.Client);

        var response = await manager.Client.PutAsJsonAsync($"/v1/users/{member.Id}/qualifications", new { codes = Qualifications, expectedVersion = version });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var seen = await JsonAsync(response);
        Assert.DoesNotContain(seen.GetProperty("qualifications").EnumerateArray(), q => q.GetProperty("code").GetString() == "firearm-licence");
        Assert.Equal("trained", seen.GetProperty("trustLevel").GetString());
        var own = await JsonAsync(await member.Client.GetAsync("/v1/me"));
        Assert.Contains(own.GetProperty("user").GetProperty("qualifications").EnumerateArray(), q => q.GetProperty("code").GetString() == "firearm-licence");
    }
}
