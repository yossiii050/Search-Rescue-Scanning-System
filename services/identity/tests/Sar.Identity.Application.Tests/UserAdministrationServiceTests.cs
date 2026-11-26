using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Identity.Application;
using Sar.Identity.Domain;

namespace Sar.Identity.Application.Tests;

public sealed class UserAdministrationServiceTests
{
    private sealed class RecordingStore : IAdministrationStore
    {
        public bool? TlFlag { get; private set; }

        public IReadOnlyCollection<string>? AdministratorRoles { get; private set; }

        public Task<ChangeResult> ReplaceRolesAsync(Guid userId, IReadOnlyList<string> roles, long expectedVersion, string actor, IReadOnlyCollection<string> administratorRoles, CancellationToken cancellationToken)
        {
            AdministratorRoles = administratorRoles;
            return Task.FromResult(ChangeResult.Of(ChangeStatus.Ok));
        }

        public Task<ChangeResult> ReplaceQualificationsAsync(Guid userId, IReadOnlyList<string> codes, long expectedVersion, string actor, bool tlQualifiedRevokedWhileAppointed, CancellationToken cancellationToken)
        {
            TlFlag = tlQualifiedRevokedWhileAppointed;
            return Task.FromResult(ChangeResult.Of(ChangeStatus.Ok));
        }

        public Task<ChangeResult> SetBlockedAsync(Guid userId, bool blocked, long expectedVersion, string actor, IReadOnlyCollection<string> administratorRoles, CancellationToken cancellationToken) => Task.FromResult(ChangeResult.Of(ChangeStatus.Ok));

        public Task<ChangeResult> RecordCredentialResetAsync(Guid userId, long expectedVersion, string actor, CancellationToken cancellationToken) => Task.FromResult(ChangeResult.Of(ChangeStatus.Ok));

        public Task<QualificationCatalog> GetCatalogAsync(CancellationToken cancellationToken) => Task.FromResult(new QualificationCatalog(1, []));

        public Task<CatalogChangeResult> AddTagAsync(QualificationTag tag, string actor, CancellationToken cancellationToken) => Task.FromResult(new CatalogChangeResult(ChangeStatus.Ok));
    }

    private sealed class Appointments(bool appointed) : ITeamLeaderAppointments
    {
        public Task<bool> IsAppointedAsync(Guid userId, CancellationToken cancellationToken) => Task.FromResult(appointed);
    }

    private readonly FakeProfileStore _profiles = new();
    private readonly RecordingStore _store = new();

    private UserAdministrationService Service(bool appointed = false)
    {
        var authorization = new AuthorizationOptions();
        authorization.Bundles["admin-role"] = [new CapabilityGrant { Capability = Capabilities.UsersRolesManage }];
        authorization.Bundles["scoped-role"] = [new CapabilityGrant { Capability = Capabilities.UsersRolesManage, Scope = CapabilityScope.Exercise }];
        authorization.Bundles["plain-role"] = [new CapabilityGrant { Capability = Capabilities.C2View }];
        return new UserAdministrationService(
            _store,
            _profiles,
            new Appointments(appointed),
            Options.Create(new RolesOptions { AssignableRoles = ["admin-role", "scoped-role", "plain-role"] }),
            Options.Create(authorization));
    }

    private UserProfile Member(params string[] qualifications)
    {
        var profile = UserProfile.Provision(Guid.NewGuid(), "Dana", "+972501234567", DateTimeOffset.UtcNow) with { QualificationCodes = qualifications };
        _profiles.Profiles[profile.UserId] = profile;
        return profile;
    }

    [Fact]
    public async Task Only_roles_that_grant_role_management_without_a_scope_count_as_administrator_roles()
    {
        await Service().ReplaceRolesAsync(Guid.NewGuid(), ["plain-role"], 1, "actor", CancellationToken.None);

        Assert.Equal(["admin-role"], _store.AdministratorRoles);
    }

    [Fact]
    public async Task A_role_outside_the_assignable_list_is_refused_with_the_offending_code()
    {
        var result = await Service().ReplaceRolesAsync(Guid.NewGuid(), ["plain-role", "wizard"], 1, "actor", CancellationToken.None);

        Assert.Equal(ChangeStatus.UnknownRole, result.Status);
        Assert.Equal("wizard", result.Value);
        Assert.Null(_store.AdministratorRoles);
    }

    [Fact]
    public async Task Revoking_TL_qualified_from_an_appointed_team_leader_sets_the_warning_flag()
    {
        var member = Member("tl-qualified", "trained");

        await Service(appointed: true).ReplaceQualificationsAsync(member.UserId, ["trained"], member.Version, "actor", CancellationToken.None);

        Assert.True(_store.TlFlag);
    }

    [Fact]
    public async Task Revoking_TL_qualified_from_a_user_who_is_not_appointed_sets_no_flag()
    {
        var member = Member("tl-qualified");

        await Service(appointed: false).ReplaceQualificationsAsync(member.UserId, [], member.Version, "actor", CancellationToken.None);

        Assert.False(_store.TlFlag);
    }

    [Fact]
    public async Task Keeping_TL_qualified_or_changing_other_tags_sets_no_flag_even_for_an_appointed_leader()
    {
        var member = Member("tl-qualified");

        await Service(appointed: true).ReplaceQualificationsAsync(member.UserId, ["tl-qualified", "medical"], member.Version, "actor", CancellationToken.None);

        Assert.False(_store.TlFlag);
    }

    [Theory]
    [InlineData("Not Kebab")]
    [InlineData("")]
    [InlineData("UPPER")]
    public async Task A_malformed_tag_code_is_an_invalid_request(string code)
    {
        var member = Member();

        Assert.Equal(ChangeStatus.InvalidRequest, (await Service().ReplaceQualificationsAsync(member.UserId, [code], member.Version, "actor", CancellationToken.None)).Status);
        Assert.Equal(ChangeStatus.InvalidRequest, (await Service().AddTagAsync(code, false, "actor", CancellationToken.None)).Status);
    }

    [Fact]
    public async Task A_version_below_one_is_an_invalid_request()
    {
        Assert.Equal(ChangeStatus.InvalidRequest, (await Service().ReplaceRolesAsync(Guid.NewGuid(), [], 0, "actor", CancellationToken.None)).Status);
    }
}
