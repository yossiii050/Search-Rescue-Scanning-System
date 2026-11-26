using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Identity.Application;
using Sar.Identity.Domain;

namespace Sar.Identity.Application.Tests;

public sealed class UserLifecycleServiceTests
{
    private sealed class ScriptedStore(ChangeStatus outcome) : IAdministrationStore
    {
        public bool Throw { get; set; }

        public int BlockCalls { get; private set; }

        public int ResetCalls { get; private set; }

        public Task<ChangeResult> SetBlockedAsync(Guid userId, bool blocked, long expectedVersion, string actor, IReadOnlyCollection<string> administratorRoles, CancellationToken cancellationToken)
        {
            BlockCalls++;
            if (Throw)
            {
                throw new InvalidOperationException("database down");
            }

            return Task.FromResult(ChangeResult.Of(outcome));
        }

        public Task<ChangeResult> RecordCredentialResetAsync(Guid userId, string actor, CancellationToken cancellationToken)
        {
            ResetCalls++;
            return Task.FromResult(ChangeResult.Of(outcome));
        }

        public Task<ChangeResult> ReplaceRolesAsync(Guid userId, IReadOnlyList<string> roles, long expectedVersion, string actor, IReadOnlyCollection<string> administratorRoles, CancellationToken cancellationToken) => throw new NotSupportedException();

        public Task<ChangeResult> ReplaceQualificationsAsync(Guid userId, IReadOnlyList<string> codes, long expectedVersion, string actor, bool tlQualifiedRevokedWhileAppointed, CancellationToken cancellationToken) => throw new NotSupportedException();

        public Task<QualificationCatalog> GetCatalogAsync(CancellationToken cancellationToken) => throw new NotSupportedException();

        public Task<CatalogChangeResult> AddTagAsync(QualificationTag tag, string actor, CancellationToken cancellationToken) => throw new NotSupportedException();
    }

    private sealed class NoAppointments : ITeamLeaderAppointments
    {
        public Task<bool> IsAppointedAsync(Guid userId, CancellationToken cancellationToken) => Task.FromResult(false);
    }

    private readonly FakeKeycloak _keycloak = new();
    private readonly FakeProfileStore _profiles = new();

    private UserLifecycleService Service(ScriptedStore store)
    {
        var authorization = new AuthorizationOptions();
        authorization.Bundles["admin-role"] = [new CapabilityGrant { Capability = Capabilities.UsersRolesManage }];
        var administration = new UserAdministrationService(store, _profiles, new NoAppointments(), Options.Create(new RolesOptions { AssignableRoles = ["admin-role"] }), Options.Create(authorization));
        return new UserLifecycleService(_keycloak, _profiles, store, administration, NullLogger<UserLifecycleService>.Instance);
    }

    private UserProfile Member(string status = UserStatuses.Active)
    {
        var profile = UserProfile.Provision(Guid.NewGuid(), "Dana", "+972501234567", DateTimeOffset.UtcNow) with { Status = status };
        _profiles.Profiles[profile.UserId] = profile;
        _keycloak.Users[profile.UserId] = new KeycloakUser(profile.UserId, "dana", true, "Dana", "+972501234567", DateTimeOffset.UtcNow);
        return profile;
    }

    [Fact]
    public async Task Blocking_disables_the_account_then_ends_its_sessions_then_commits()
    {
        var store = new ScriptedStore(ChangeStatus.Ok);
        var member = Member();

        var result = await Service(store).BlockAsync(member.UserId, member.Version, "actor", CancellationToken.None);

        Assert.Equal(ChangeStatus.Ok, result.Status);
        Assert.Equal(["disable", "revoke"], _keycloak.Calls);
        Assert.Equal(1, store.BlockCalls);
    }

    [Fact]
    public async Task When_Keycloak_is_down_nothing_is_committed()
    {
        var store = new ScriptedStore(ChangeStatus.Ok);
        var member = Member();
        _keycloak.Down = true;

        var result = await Service(store).BlockAsync(member.UserId, member.Version, "actor", CancellationToken.None);

        Assert.Equal(ChangeStatus.KeycloakUnavailable, result.Status);
        Assert.Equal(0, store.BlockCalls);
    }

    [Fact]
    public async Task A_refused_commit_puts_the_account_back()
    {
        var store = new ScriptedStore(ChangeStatus.LastAdministrator);
        var member = Member();

        var result = await Service(store).BlockAsync(member.UserId, member.Version, "actor", CancellationToken.None);

        Assert.Equal(ChangeStatus.LastAdministrator, result.Status);
        Assert.Equal(["disable", "revoke", "enable"], _keycloak.Calls);
        Assert.True(_keycloak.Enabled[member.UserId]);
    }

    [Fact]
    public async Task A_stale_version_touches_nothing()
    {
        var store = new ScriptedStore(ChangeStatus.Ok);
        var member = Member();

        var result = await Service(store).BlockAsync(member.UserId, member.Version + 3, "actor", CancellationToken.None);

        Assert.Equal(ChangeStatus.VersionConflict, result.Status);
        Assert.Equal(member.Version, result.Conflict!.CurrentVersion);
        Assert.Empty(_keycloak.Calls);
        Assert.Equal(0, store.BlockCalls);
    }

    [Fact]
    public async Task Blocking_a_blocked_user_repairs_Keycloak_without_a_new_commit_and_unblocking_an_active_one_does_nothing()
    {
        var store = new ScriptedStore(ChangeStatus.Ok);
        var blocked = Member(UserStatuses.Blocked);
        var active = Member();

        Assert.Equal(ChangeStatus.Ok, (await Service(store).BlockAsync(blocked.UserId, blocked.Version, "a", CancellationToken.None)).Status);
        Assert.Equal(["disable", "revoke"], _keycloak.Calls);
        _keycloak.Calls.Clear();
        Assert.Equal(ChangeStatus.Ok, (await Service(store).UnblockAsync(active.UserId, active.Version, "a", CancellationToken.None)).Status);

        Assert.Empty(_keycloak.Calls);
        Assert.Equal(0, store.BlockCalls);
    }

    [Fact]
    public async Task A_failure_after_the_account_was_disabled_puts_it_back_and_reports_Keycloak_unavailable()
    {
        var store = new ScriptedStore(ChangeStatus.Ok);
        var member = Member();
        _keycloak.FailRevoke = true;

        var result = await Service(store).BlockAsync(member.UserId, member.Version, "actor", CancellationToken.None);

        Assert.Equal(ChangeStatus.KeycloakUnavailable, result.Status);
        Assert.True(_keycloak.Enabled[member.UserId]);
        Assert.Equal(0, store.BlockCalls);
    }

    [Fact]
    public async Task A_database_failure_after_Keycloak_was_changed_puts_the_account_back()
    {
        var store = new ScriptedStore(ChangeStatus.Ok) { Throw = true };
        var member = Member();

        await Assert.ThrowsAsync<InvalidOperationException>(() => Service(store).BlockAsync(member.UserId, member.Version, "actor", CancellationToken.None));

        Assert.True(_keycloak.Enabled[member.UserId]);
    }

    [Fact]
    public async Task Blocking_the_last_administrator_is_refused_before_Keycloak_is_touched()
    {
        var store = new ScriptedStore(ChangeStatus.Ok);
        var admin = Member() with { RoleCodes = ["admin-role"] };
        _profiles.Profiles[admin.UserId] = admin;

        var result = await Service(store).BlockAsync(admin.UserId, admin.Version, "actor", CancellationToken.None);

        Assert.Equal(ChangeStatus.LastAdministrator, result.Status);
        Assert.Empty(_keycloak.Calls);
        Assert.Equal(0, store.BlockCalls);
    }

    [Fact]
    public async Task An_administrator_can_be_blocked_when_another_active_one_exists()
    {
        var store = new ScriptedStore(ChangeStatus.Ok);
        var first = Member() with { RoleCodes = ["admin-role"] };
        var second = Member() with { RoleCodes = ["admin-role"] };
        _profiles.Profiles[first.UserId] = first;
        _profiles.Profiles[second.UserId] = second;

        var result = await Service(store).BlockAsync(first.UserId, first.Version, "actor", CancellationToken.None);

        Assert.Equal(ChangeStatus.Ok, result.Status);
        Assert.Equal(1, store.BlockCalls);
    }

    [Fact]
    public async Task Unblocking_enables_the_account_only()
    {
        var store = new ScriptedStore(ChangeStatus.Ok);
        var blocked = Member(UserStatuses.Blocked);

        await Service(store).UnblockAsync(blocked.UserId, blocked.Version, "a", CancellationToken.None);

        Assert.Equal(["enable"], _keycloak.Calls);
    }

    [Fact]
    public async Task A_credential_reset_sets_a_temporary_password_and_ends_the_sessions()
    {
        var store = new ScriptedStore(ChangeStatus.Ok);
        var member = Member();

        var result = await Service(store).ResetCredentialsAsync(member.UserId, "Temp-Password-1", member.Version, "actor", CancellationToken.None);

        Assert.Equal(ChangeStatus.Ok, result.Status);
        Assert.Equal(["password", "revoke"], _keycloak.Calls);
        Assert.Equal(1, store.ResetCalls);
    }

    [Theory]
    [InlineData("short")]
    [InlineData("")]
    public async Task A_too_short_temporary_password_is_refused_before_anything_happens(string password)
    {
        var store = new ScriptedStore(ChangeStatus.Ok);
        var member = Member();

        var result = await Service(store).ResetCredentialsAsync(member.UserId, password, member.Version, "actor", CancellationToken.None);

        Assert.Equal(ChangeStatus.InvalidRequest, result.Status);
        Assert.Empty(_keycloak.Calls);
    }

    [Fact]
    public async Task A_reset_of_an_unknown_user_is_not_found_and_an_account_missing_in_Keycloak_is_not_found()
    {
        var store = new ScriptedStore(ChangeStatus.Ok);
        var member = Member();
        _keycloak.Users.Remove(member.UserId);

        Assert.Equal(ChangeStatus.NotFound, (await Service(store).ResetCredentialsAsync(Guid.NewGuid(), "Temp-Password-1", 1, "a", CancellationToken.None)).Status);
        Assert.Equal(ChangeStatus.NotFound, (await Service(store).ResetCredentialsAsync(member.UserId, "Temp-Password-1", member.Version, "a", CancellationToken.None)).Status);
        Assert.Equal(0, store.ResetCalls);
    }
}
