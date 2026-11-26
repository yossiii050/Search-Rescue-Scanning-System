using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Sar.Authorization;
using Sar.Identity.Application;
using Sar.Identity.Domain;
using Sar.Testing;

namespace Sar.Identity.Api.Tests;

/// <summary>Reconciliation, the seeded administrator, and the route table, on real infrastructure (S4-05 AC 2, 3, 5).</summary>
[Collection("infrastructure")]
[Trait("Category", "Integration")]
public sealed class ProvisioningJobsTests(InfrastructureFixture infra, KeycloakFixture keycloak)
{
    private static async Task<bool> WaitAsync(Func<Task<bool>> condition, TimeSpan? timeout = null)
    {
        var deadline = DateTime.UtcNow + (timeout ?? TimeSpan.FromSeconds(30));
        while (DateTime.UtcNow < deadline)
        {
            if (await condition())
            {
                return true;
            }

            await Task.Delay(100);
        }

        return false;
    }

    [Fact]
    public async Task Reconciliation_provisions_a_registered_user_who_never_called_identity()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        await using var tap = new EventTap(infra.NatsUrl);
        var user = await keycloak.CreateUserAsync(displayName: "Never Called");

        int created;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            created = await scope.ServiceProvider.GetRequiredService<ReconciliationService>().RunAsync(CancellationToken.None);
        }

        Assert.True(created >= 1);
        await tap.WaitAsync(user.Id, "sar.identity.user-provisioned.v1");
        await using var db = await Database.OpenAsync(factory.ConnectionString);
        Assert.Equal(1, await db.ScalarAsync($"SELECT count(*) FROM users WHERE user_id = '{user.Id}' AND version = 1 AND cardinality(global_roles) = 0"));

        // The user who now calls identity is not provisioned a second time.
        using var client = factory.ClientWithToken(await keycloak.UserTokenAsync(user));
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/v1/me")).StatusCode);
        await Task.Delay(500);
        Assert.Single(tap.Of(user.Id));
    }

    [Fact]
    public async Task The_background_job_reconciles_without_being_asked()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak, extra: new()
        {
            ["Sar:Identity:Reconciliation:Enabled"] = "true",
            ["Sar:Identity:Reconciliation:Interval"] = "00:00:01",
        });
        _ = factory.Server;
        var user = await keycloak.CreateUserAsync();

        var provisioned = await WaitAsync(async () =>
        {
            await using var db = await Database.OpenAsync(factory.ConnectionString);
            return await db.ScalarAsync($"SELECT count(*) FROM users WHERE user_id = '{user.Id}'") == 1;
        });

        Assert.True(provisioned, "the periodic job did not provision the account");
    }

    [Fact]
    public async Task The_configured_administrator_is_seeded_can_log_in_and_a_restart_creates_no_second_one()
    {
        var username = "root" + Guid.NewGuid().ToString("N")[..8];
        var temporary = "Temp-" + Guid.NewGuid().ToString("N")[..12];
        var connection = await infra.CreateDatabaseAsync();
        var settings = new Dictionary<string, string?>
        {
            ["Sar:Identity:InitialAdministrator:Username"] = username,
            ["Sar:Identity:InitialAdministrator:DisplayName"] = "Root Admin",
            ["Sar:Identity:InitialAdministrator:Phone"] = "+972500000042",
            ["Sar:Identity:InitialAdministrator:TemporaryPassword"] = temporary,
        };
        await using var tap = new EventTap(infra.NatsUrl);
        Guid adminId;
        System.Collections.Concurrent.ConcurrentQueue<string> logs;
        await using (var first = await IdentityFactory.CreateAsync(infra, keycloak, connection, settings))
        {
            _ = first.Server;
            logs = first.Logs;
            Assert.True(await WaitAsync(async () =>
            {
                await using var db = await Database.OpenAsync(connection);
                return await db.ScalarAsync("SELECT count(*) FROM users WHERE 'system-administrator' = ANY(global_roles)") == 1;
            }), "the administrator was not seeded");
            await using var db = await Database.OpenAsync(connection);
            adminId = Guid.Parse((await GetUserIdAsync(db))!);
            Assert.Equal(1, await db.ScalarAsync("SELECT count(*) FROM audit_entries WHERE action = 'admin.seeded' AND actor = 'system'"));

            // At the first login the user changes the temporary password; the test does the same through the admin API.
            await keycloak.CompleteFirstLoginAsync(adminId, "Changed-Password-1");
            using var client = first.ClientWithToken(await keycloak.PasswordTokenAsync(username, "Changed-Password-1"));
            var me = JsonDocument.Parse(await (await client.GetAsync("/v1/me")).Content.ReadAsStringAsync()).RootElement;
            Assert.Equal(["system-administrator"], me.GetProperty("user").GetProperty("globalRoles").EnumerateArray().Select(r => r.GetString()));
            Assert.Contains(me.GetProperty("capabilities").EnumerateArray(), c => c.GetProperty("capability").GetString() == Capabilities.UsersRolesManage && c.GetProperty("scope").GetString() == "all");
            var state = (await tap.WaitAsync(adminId, "sar.identity.user-provisioned.v1")).Data;
            Assert.Equal(["system-administrator"], state.GetProperty("globalRoles").EnumerateArray().Select(r => r.GetString()));
        }

        // A restart on the same database: no second administrator, no second Keycloak account, no second audit entry.
        await using (var restarted = await IdentityFactory.CreateAsync(infra, keycloak, connection, settings))
        {
            _ = restarted.Server;
            await Task.Delay(2000);
            await using var db = await Database.OpenAsync(connection);
            Assert.Equal(1, await db.ScalarAsync("SELECT count(*) FROM users WHERE 'system-administrator' = ANY(global_roles)"));
            Assert.Equal(1, await db.ScalarAsync("SELECT count(*) FROM audit_entries WHERE action = 'admin.seeded'"));
            Assert.Equal(adminId, await keycloak.FindUserIdAsync(username));
            Assert.DoesNotContain(restarted.Logs, line => line.Contains(temporary, StringComparison.Ordinal) || line.Contains(keycloak.IdentityAdminClientSecret, StringComparison.Ordinal));
        }

        // NFR-602: the temporary password and the new password never reach a log line.
        Assert.DoesNotContain(logs, line => line.Contains(temporary, StringComparison.Ordinal) || line.Contains("Changed-Password-1", StringComparison.Ordinal) || line.Contains(keycloak.IdentityAdminClientSecret, StringComparison.Ordinal));
    }

    private static async Task<string?> GetUserIdAsync(Database db)
    {
        // The single administrator of this database.
        var id = await db.ScalarTextAsync("SELECT user_id::text FROM users WHERE 'system-administrator' = ANY(global_roles)");
        return id;
    }

    [Fact]
    public async Task An_existing_account_with_the_configured_name_is_reused_and_becomes_the_administrator()
    {
        var existing = await keycloak.CreateUserAsync(displayName: "Already Here");
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak, extra: new()
        {
            ["Sar:Identity:InitialAdministrator:Username"] = existing.Username,
            ["Sar:Identity:InitialAdministrator:Phone"] = "+972500000043",
            ["Sar:Identity:InitialAdministrator:TemporaryPassword"] = "Temp-Password-9",
        });
        _ = factory.Server;

        var seeded = await WaitAsync(async () =>
        {
            await using var db = await Database.OpenAsync(factory.ConnectionString);
            return await db.ScalarAsync($"SELECT count(*) FROM users WHERE user_id = '{existing.Id}' AND 'system-administrator' = ANY(global_roles)") == 1;
        });

        Assert.True(seeded);
    }

    [Fact]
    public async Task A_configured_administrator_without_a_phone_stops_startup_naming_the_key()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak, extra: new()
        {
            ["Sar:Identity:InitialAdministrator:Username"] = "someone",
            ["Sar:Identity:InitialAdministrator:TemporaryPassword"] = "Temp-Password-9",
        });

        var error = Assert.ThrowsAny<Exception>(() => factory.CreateClient());

        Assert.Contains("Sar:Identity:InitialAdministrator:Phone", error.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Every_endpoint_but_health_declares_a_capability_or_is_the_authenticated_only_me_endpoint()
    {
        await using var factory = await IdentityFactory.CreateAsync(infra, keycloak);
        using var client = factory.CreateClient();
        var endpoints = factory.Services.GetServices<EndpointDataSource>().SelectMany(s => s.Endpoints).OfType<RouteEndpoint>().ToList();

        var unguarded = endpoints
            .Where(e => e.RoutePattern.RawText?.StartsWith("/health", StringComparison.Ordinal) != true)
            .Where(e => e.Metadata.GetMetadata<CapabilityRequirement>() is null && e.Metadata.GetMetadata<AuthenticatedOnly>() is null)
            .Select(e => e.RoutePattern.RawText)
            .ToList();

        Assert.Empty(unguarded);
        Assert.Contains(endpoints, e => e.RoutePattern.RawText == "/v1/me" && e.Metadata.GetMetadata<AuthenticatedOnly>() is not null);
    }
}
