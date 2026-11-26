using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Identity.Application;
using Sar.Identity.Domain;

namespace Sar.Identity.Application.Tests;

public sealed class UserMapperTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 26, 12, 0, 0, TimeSpan.Zero);

    private static readonly QualificationCatalog Catalog = new(1, [new QualificationTag("trained", false), new QualificationTag("firearm-licence", true)]);

    private static UserMapper Mapper(Action<AuthorizationOptions>? configure = null)
    {
        var options = new AuthorizationOptions();
        options.Bundles["casual"] = [new CapabilityGrant { Capability = "presence.view" }];
        options.Bundles["trained"] = [new CapabilityGrant { Capability = "scan.operate" }];
        options.Bundles["c2-operator"] = [new CapabilityGrant { Capability = "c2.view" }, new CapabilityGrant { Capability = "incidents.create", Scope = CapabilityScope.Exercise }];
        options.Bundles["incident-commander"] = [new CapabilityGrant { Capability = "incidents.create" }];
        configure?.Invoke(options);
        return new UserMapper(Options.Create(options));
    }

    private static UserProfile Profile(IEnumerable<string>? roles = null, string? status = null) =>
        UserProfile.Provision(Guid.NewGuid(), "Dana", "+972501234567", Now, roles) with { Status = status ?? UserStatuses.Active };

    [Fact]
    public void A_casual_user_has_the_capabilities_of_the_casual_bundle_only()
    {
        var me = Mapper().ToMe(Profile(), Catalog);

        Assert.Equal(["presence.view"], me.Capabilities.Select(c => c.Capability));
        Assert.Equal("casual", me.User.TrustLevel);
        Assert.Empty(me.User.GlobalRoles);
    }

    [Fact]
    public void Capabilities_are_the_union_of_the_role_bundles_and_the_widest_scope_wins()
    {
        var grants = Mapper().EffectiveCapabilities(Profile(["incident-commander", "c2-operator"]));

        Assert.Equal("all", grants.Single(g => g.Capability == "incidents.create").Scope);
        Assert.Equal("all", grants.Single(g => g.Capability == "c2.view").Scope);
    }

    [Fact]
    public void An_exercise_only_grant_is_reported_as_exercise_only()
    {
        var grants = Mapper().EffectiveCapabilities(Profile(["c2-operator"]));

        Assert.Equal("exercise-only", grants.Single(g => g.Capability == "incidents.create").Scope);
    }

    [Fact]
    public void A_blocked_user_has_no_capabilities()
    {
        var grants = Mapper().EffectiveCapabilities(Profile(["c2-operator"], UserStatuses.Blocked));

        Assert.Empty(grants);
    }

    [Fact]
    public void A_role_without_a_bundle_grants_nothing()
    {
        var grants = Mapper().EffectiveCapabilities(Profile(["exercise-controller"]));

        Assert.Equal(["presence.view"], grants.Select(g => g.Capability));
    }

    [Fact]
    public void The_capabilities_version_changes_when_the_capabilities_change_and_not_otherwise()
    {
        var mapper = Mapper();
        var casual = Profile();
        var promoted = casual.WithRoleAdded("c2-operator", Now.AddMinutes(1));

        Assert.Equal(mapper.ToMe(casual, Catalog).CapabilitiesVersion, mapper.ToMe(casual with { DisplayName = "Other" }, Catalog).CapabilitiesVersion);
        Assert.NotEqual(mapper.ToMe(casual, Catalog).CapabilitiesVersion, mapper.ToMe(promoted, Catalog).CapabilitiesVersion);
    }

    [Fact]
    public void The_events_state_carries_the_full_authorization_state()
    {
        var profile = Profile(["system-administrator"]);

        var state = IdentityEvents.AuthState(profile);

        Assert.Equal(profile.UserId, state.UserId);
        Assert.Equal(1, state.Version);
        Assert.Equal("active", state.Status);
        Assert.Equal(["system-administrator"], state.GlobalRoles);
        Assert.Equal("casual", state.TrustLevel);
        Assert.Equal("Dana", state.DisplayName);
    }

    [Fact]
    public void Sensitive_tags_are_left_out_unless_the_caller_may_see_them_and_the_trust_level_still_counts_them()
    {
        var profile = Profile() with { QualificationCodes = ["firearm-licence", "tl-qualified", "trained"] };

        var hidden = UserMapper.ToUser(profile, Catalog, includeSensitive: false);
        var shown = UserMapper.ToUser(profile, Catalog, includeSensitive: true);

        Assert.DoesNotContain(hidden.Qualifications, q => q.Code == "firearm-licence");
        Assert.Contains(shown.Qualifications, q => q.Code == "firearm-licence" && q.Sensitive);
        Assert.Equal("tl-qualified", hidden.TrustLevel);
    }

    [Fact]
    public void A_code_missing_from_the_catalog_counts_as_sensitive()
    {
        var profile = Profile() with { QualificationCodes = ["mystery"] };

        Assert.Empty(UserMapper.ToUser(profile, Catalog, includeSensitive: false).Qualifications);
    }
}
