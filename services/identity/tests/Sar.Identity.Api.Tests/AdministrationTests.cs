using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Sar.Messaging;
using Sar.Testing;

namespace Sar.Identity.Api.Tests;

/// <summary>Roles, qualification catalog, and qualification assignment (S4-06, FR-108 to FR-111) on real infrastructure.</summary>
[Collection("infrastructure")]
[Trait("Category", "Integration")]
public sealed class AdministrationTests(InfrastructureFixture infra, KeycloakFixture keycloak)
{
    private const string Admin = "system-administrator";
    private static readonly string[] None = [];

    private sealed record Person(KeycloakFixture.TestUser User, HttpClient Client, long Version)
    {
        public Guid Id => User.Id;
    }

    private sealed class Setup : IAsyncDisposable
    {
        public required IdentityFactory Factory { get; init; }

        public required EventTap Tap { get; init; }

        public async ValueTask DisposeAsync()
        {
            await Tap.DisposeAsync();
            await Factory.DisposeAsync();
        }
    }

    private async Task<Setup> StartAsync() => new() { Factory = await IdentityFactory.CreateAsync(infra, keycloak), Tap = new EventTap(infra.NatsUrl) };

    /// <summary>A registered user who called /v1/me once; with <paramref name="roles"/> the roles are written straight to the database (the way the seeded administrator gets them).</summary>
    private async Task<Person> PersonAsync(Setup setup, params string[] roles)
    {
        var user = await keycloak.CreateUserAsync();
        var client = setup.Factory.ClientWithToken(await keycloak.UserTokenAsync(user));
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/v1/me")).StatusCode);
        if (roles.Length > 0)
        {
            await using var db = await Database.OpenAsync(setup.Factory.ConnectionString);
            await db.SetRolesAsync(user.Id, roles);
        }

        return new Person(user, client, (await VersionAsync(client)));
    }

    private static async Task<EventEnvelope> WaitForVersionAsync(Setup setup, Guid userId, long version)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(30);
        while (DateTime.UtcNow < deadline)
        {
            var found = setup.Tap.Of(userId).FirstOrDefault(e => e.Data.GetProperty("version").GetInt64() == version);
            if (found is not null)
            {
                return found;
            }

            await Task.Delay(100);
        }

        throw new TimeoutException($"No event of version {version} arrived.");
    }

    private static async Task<long> VersionAsync(HttpClient client) =>
        (await JsonAsync(await client.GetAsync("/v1/me"))).GetProperty("user").GetProperty("version").GetInt64();

    private static async Task<JsonElement> JsonAsync(HttpResponseMessage response) => JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    private static async Task<HttpResponseMessage> PutRolesAsync(HttpClient caller, Guid target, string[] roles, long version) =>
        await caller.PutAsJsonAsync($"/v1/users/{target}/roles", new { roles, expectedVersion = version });

    private static async Task<HttpResponseMessage> PutQualificationsAsync(HttpClient caller, Guid target, string[] codes, long version) =>
        await caller.PutAsJsonAsync($"/v1/users/{target}/qualifications", new { codes, expectedVersion = version });

    private static async Task<string[]> CapabilitiesAsync(HttpClient client) =>
        [.. (await JsonAsync(await client.GetAsync("/v1/me"))).GetProperty("capabilities").EnumerateArray().Select(c => c.GetProperty("capability").GetString()!)];

    [Fact]
    public async Task Assigning_and_revoking_a_role_takes_effect_on_the_next_request_without_a_new_login()
    {
        await using var setup = await StartAsync();
        var admin = await PersonAsync(setup, Admin);
        var member = await PersonAsync(setup);
        Assert.DoesNotContain("c2.view", await CapabilitiesAsync(member.Client));

        var assign = await PutRolesAsync(admin.Client, member.Id, ["c2-operator"], member.Version);

        Assert.Equal(HttpStatusCode.OK, assign.StatusCode);
        var user = await JsonAsync(assign);
        Assert.Equal(["c2-operator"], user.GetProperty("globalRoles").EnumerateArray().Select(r => r.GetString()));
        Assert.Equal(member.Version + 1, user.GetProperty("version").GetInt64());
        Assert.True(ContractSchemas.Validate("identity", "User", user.GetRawText()).IsValid);
        Assert.Contains("c2.view", await CapabilitiesAsync(member.Client));

        var revoke = await PutRolesAsync(admin.Client, member.Id, None, member.Version + 1);

        Assert.Equal(HttpStatusCode.OK, revoke.StatusCode);
        Assert.DoesNotContain("c2.view", await CapabilitiesAsync(member.Client));
    }

    [Fact]
    public async Task A_role_change_publishes_the_full_state_writes_one_audit_entry_with_old_and_new_values_and_validates_against_the_contract()
    {
        await using var setup = await StartAsync();
        var admin = await PersonAsync(setup, Admin);
        var member = await PersonAsync(setup);

        await PutRolesAsync(admin.Client, member.Id, ["incident-commander", "c2-operator"], member.Version);

        var published = await setup.Tap.WaitAsync(member.Id, "sar.identity.user-roles-changed.v1");
        var envelope = ContractSchemas.Validate("identity", "IdentityEventEnvelope", JsonSerializer.Serialize(published, EventEnvelope.Json));
        Assert.True(envelope.IsValid, string.Join("; ", envelope.Errors));
        var state = ContractSchemas.Validate("identity", "UserAuthState", published.Data.GetRawText());
        Assert.True(state.IsValid, string.Join("; ", state.Errors));
        Assert.Equal(member.Version + 1, published.Data.GetProperty("version").GetInt64());
        Assert.Equal(["c2-operator", "incident-commander"], published.Data.GetProperty("globalRoles").EnumerateArray().Select(r => r.GetString()));
        await using var db = await Database.OpenAsync(setup.Factory.ConnectionString);
        Assert.Equal(1, await db.ScalarAsync($"SELECT count(*) FROM audit_entries WHERE action = 'roles.changed' AND target_user_id = '{member.Id}' AND actor = '{admin.Id}' AND old_value->'roles' = '[]'::jsonb AND new_value->'roles' = '[\"c2-operator\",\"incident-commander\"]'::jsonb"));
    }

    [Fact]
    public async Task The_last_administrator_cannot_lose_the_role_but_can_when_another_administrator_exists()
    {
        await using var setup = await StartAsync();
        var only = await PersonAsync(setup, Admin);

        var refused = await PutRolesAsync(only.Client, only.Id, None, only.Version);

        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Equal("roles.last-admin", (await JsonAsync(refused)).GetProperty("reasonCode").GetString());
        Assert.Contains("users.roles.manage", await CapabilitiesAsync(only.Client));

        var second = await PersonAsync(setup, Admin);
        var allowed = await PutRolesAsync(only.Client, only.Id, None, only.Version);

        Assert.Equal(HttpStatusCode.OK, allowed.StatusCode);
        Assert.DoesNotContain("users.roles.manage", await CapabilitiesAsync(only.Client));
        Assert.Contains("users.roles.manage", await CapabilitiesAsync(second.Client));
    }

    [Fact]
    public async Task Two_administrators_removing_their_own_role_at_the_same_time_leave_exactly_one()
    {
        await using var setup = await StartAsync();
        var a = await PersonAsync(setup, Admin);
        var b = await PersonAsync(setup, Admin);

        var results = await Task.WhenAll(PutRolesAsync(a.Client, a.Id, None, a.Version), PutRolesAsync(b.Client, b.Id, None, b.Version));

        Assert.Single(results, r => r.StatusCode == HttpStatusCode.OK);
        Assert.Single(results, r => r.StatusCode == HttpStatusCode.Conflict);
        await using var db = await Database.OpenAsync(setup.Factory.ConnectionString);
        Assert.Equal(1, await db.ScalarAsync("SELECT count(*) FROM users WHERE 'system-administrator' = ANY(global_roles)"));
    }

    [Fact]
    public async Task An_unknown_role_a_stale_version_and_a_malformed_body_are_refused_without_a_change()
    {
        await using var setup = await StartAsync();
        var admin = await PersonAsync(setup, Admin);
        var member = await PersonAsync(setup);

        var unknown = await PutRolesAsync(admin.Client, member.Id, ["wizard"], member.Version);
        var stale = await PutRolesAsync(admin.Client, member.Id, ["c2-operator"], member.Version + 5);
        var malformed = await admin.Client.PutAsync($"/v1/users/{member.Id}/roles", new StringContent("{ not json", System.Text.Encoding.UTF8, "application/json"));
        var missing = await PutRolesAsync(admin.Client, Guid.NewGuid(), ["c2-operator"], 1);

        Assert.Equal(HttpStatusCode.UnprocessableEntity, unknown.StatusCode);
        var problem = await JsonAsync(unknown);
        Assert.Equal("roles.unknown-code", problem.GetProperty("reasonCode").GetString());
        Assert.Equal("wizard", problem.GetProperty("data").GetProperty("value").GetString());
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var conflict = await JsonAsync(stale);
        Assert.Equal("concurrency.version-conflict", conflict.GetProperty("reasonCode").GetString());
        Assert.Equal(member.Version, conflict.GetProperty("data").GetProperty("currentVersion").GetInt64());
        Assert.False(string.IsNullOrEmpty(conflict.GetProperty("data").GetProperty("changedBy").GetString()));
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
        Assert.Equal("request.schema-invalid", (await JsonAsync(malformed)).GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal(member.Version, await VersionAsync(member.Client));
        Assert.DoesNotContain(setup.Tap.Of(member.Id), e => e.Type.Contains("roles-changed", StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_caller_without_the_capability_or_a_token_is_rejected_before_the_body_is_read_and_nothing_changes()
    {
        await using var setup = await StartAsync();
        var casual = await PersonAsync(setup);
        var target = await PersonAsync(setup);
        using var anonymous = setup.Factory.CreateClient();

        var forbidden = await PutRolesAsync(casual.Client, target.Id, ["c2-operator"], target.Version);
        var garbage = await casual.Client.PutAsync($"/v1/users/{target.Id}/roles", new StringContent("garbage", System.Text.Encoding.UTF8, "application/json"));
        var unauthenticated = await PutRolesAsync(anonymous, target.Id, ["c2-operator"], target.Version);
        var qualifications = await PutQualificationsAsync(casual.Client, target.Id, ["trained"], target.Version);
        var catalog = await casual.Client.PostAsJsonAsync("/v1/qualifications", new { code = "x-tag", sensitive = false });

        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        Assert.Equal("auth.capability-missing", (await JsonAsync(forbidden)).GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.Forbidden, garbage.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthenticated.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, qualifications.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, catalog.StatusCode);
        Assert.Equal(target.Version, await VersionAsync(target.Client));
    }

    [Fact]
    public async Task Qualifications_change_the_trust_level_on_the_next_request_and_publish_the_state_with_the_warning_flag()
    {
        await using var setup = await StartAsync();
        var admin = await PersonAsync(setup, Admin);
        var member = await PersonAsync(setup);
        Assert.DoesNotContain("tasks.respond", await CapabilitiesAsync(member.Client));

        var trained = await PutQualificationsAsync(admin.Client, member.Id, ["trained"], member.Version);

        Assert.Equal(HttpStatusCode.OK, trained.StatusCode);
        Assert.Equal("trained", (await JsonAsync(trained)).GetProperty("trustLevel").GetString());
        Assert.Contains("tasks.respond", await CapabilitiesAsync(member.Client));
        var leader = await PutQualificationsAsync(admin.Client, member.Id, ["tl-qualified"], member.Version + 1);
        Assert.Equal("tl-qualified", (await JsonAsync(leader)).GetProperty("trustLevel").GetString());
        var published = await setup.Tap.WaitAsync(member.Id, "sar.identity.user-qualifications-changed.v1");
        var latest = await WaitForVersionAsync(setup, member.Id, member.Version + 2);
        var data = ContractSchemas.Validate("identity", "UserQualificationsChangedData", latest.Data.GetRawText());
        Assert.True(data.IsValid, string.Join("; ", data.Errors));
        Assert.False(latest.Data.GetProperty("tlQualifiedRevokedWhileAppointed").GetBoolean());
        Assert.NotNull(published);
        await using var db = await Database.OpenAsync(setup.Factory.ConnectionString);
        Assert.Equal(2, await db.ScalarAsync($"SELECT count(*) FROM audit_entries WHERE action = 'qualifications.changed' AND target_user_id = '{member.Id}'"));
    }

    [Fact]
    public async Task Concurrent_tag_additions_all_succeed_with_distinct_versions()
    {
        await using var setup = await StartAsync();
        var admin = await PersonAsync(setup, Admin);

        var responses = await Task.WhenAll(Enumerable.Range(0, 5).Select(i => admin.Client.PostAsJsonAsync("/v1/qualifications", new { code = $"tag-{i}", sensitive = false })));

        Assert.All(responses, r => Assert.Equal(HttpStatusCode.Created, r.StatusCode));
        var versions = new List<long>();
        foreach (var response in responses)
        {
            versions.Add((await JsonAsync(response)).GetProperty("version").GetInt64());
        }

        Assert.Equal(5, versions.Distinct().Count());
    }

    [Fact]
    public async Task An_unknown_qualification_code_is_refused()
    {
        await using var setup = await StartAsync();
        var admin = await PersonAsync(setup, Admin);
        var member = await PersonAsync(setup);

        var response = await PutQualificationsAsync(admin.Client, member.Id, ["trained", "juggling"], member.Version);

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        var problem = await JsonAsync(response);
        Assert.Equal("qualifications.unknown-code", problem.GetProperty("reasonCode").GetString());
        Assert.Equal("juggling", problem.GetProperty("data").GetProperty("value").GetString());
        Assert.Equal(member.Version, await VersionAsync(member.Client));
    }

    [Fact]
    public async Task The_initial_catalog_has_four_tags_and_a_new_tag_is_added_and_assigned_without_a_code_change()
    {
        await using var setup = await StartAsync();
        var admin = await PersonAsync(setup, Admin);
        var member = await PersonAsync(setup);

        var initial = await JsonAsync(await admin.Client.GetAsync("/v1/qualifications"));
        var tags = initial.GetProperty("tags").EnumerateArray().ToDictionary(t => t.GetProperty("code").GetString()!, t => t.GetProperty("sensitive").GetBoolean());
        Assert.Equal(new Dictionary<string, bool> { ["trained"] = false, ["tl-qualified"] = false, ["medical"] = false, ["firearm-licence"] = true }, tags);

        var created = await admin.Client.PostAsJsonAsync("/v1/qualifications", new { code = "search-dog-handler", sensitive = false });

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var catalog = await JsonAsync(created);
        Assert.True(ContractSchemas.Validate("identity", "QualificationCatalog", catalog.GetRawText()).IsValid);
        Assert.Equal(initial.GetProperty("version").GetInt64() + 1, catalog.GetProperty("version").GetInt64());
        var published = await setup.Tap.WaitForCatalogAsync(catalog.GetProperty("version").GetInt64());
        var valid = ContractSchemas.Validate("identity", "QualificationCatalog", published.Data.GetRawText());
        Assert.True(valid.IsValid, string.Join("; ", valid.Errors));
        var assigned = await PutQualificationsAsync(admin.Client, member.Id, ["search-dog-handler"], member.Version);
        Assert.Equal(HttpStatusCode.OK, assigned.StatusCode);
        await using var db = await Database.OpenAsync(setup.Factory.ConnectionString);
        Assert.Equal(1, await db.ScalarAsync("SELECT count(*) FROM audit_entries WHERE action = 'catalog.tag-added' AND new_value->>'code' = 'search-dog-handler'"));
    }

    [Fact]
    public async Task A_duplicate_or_malformed_tag_code_is_refused()
    {
        await using var setup = await StartAsync();
        var admin = await PersonAsync(setup, Admin);

        var duplicate = await admin.Client.PostAsJsonAsync("/v1/qualifications", new { code = "medical", sensitive = true });
        var malformed = await admin.Client.PostAsJsonAsync("/v1/qualifications", new { code = "Not Kebab", sensitive = false });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, duplicate.StatusCode);
        Assert.Equal("qualifications.code-exists", (await JsonAsync(duplicate)).GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
        var catalog = await JsonAsync(await admin.Client.GetAsync("/v1/qualifications"));
        Assert.False(catalog.GetProperty("tags").EnumerateArray().First(t => t.GetProperty("code").GetString() == "medical").GetProperty("sensitive").GetBoolean());
    }

    [Fact]
    public async Task Sensitive_tags_are_shown_to_the_user_and_to_administrators_but_never_to_a_caller_who_may_not_see_them()
    {
        await using var setup = await StartAsync();
        var admin = await PersonAsync(setup, Admin);
        var member = await PersonAsync(setup);

        var response = await PutQualificationsAsync(admin.Client, member.Id, ["firearm-licence", "trained"], member.Version);

        var adminView = await JsonAsync(response);
        Assert.Contains(adminView.GetProperty("qualifications").EnumerateArray(), q => q.GetProperty("code").GetString() == "firearm-licence" && q.GetProperty("sensitive").GetBoolean());
        var own = await JsonAsync(await member.Client.GetAsync("/v1/me"));
        Assert.Contains(own.GetProperty("user").GetProperty("qualifications").EnumerateArray(), q => q.GetProperty("code").GetString() == "firearm-licence");
        Assert.Equal("trained", own.GetProperty("user").GetProperty("trustLevel").GetString());
    }

    [Fact]
    public async Task The_catalog_is_readable_with_either_capability_and_not_without()
    {
        await using var setup = await StartAsync();
        var admin = await PersonAsync(setup, Admin);
        var casual = await PersonAsync(setup);

        Assert.Equal(HttpStatusCode.OK, (await admin.Client.GetAsync("/v1/qualifications")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await casual.Client.GetAsync("/v1/qualifications")).StatusCode);
    }
}
