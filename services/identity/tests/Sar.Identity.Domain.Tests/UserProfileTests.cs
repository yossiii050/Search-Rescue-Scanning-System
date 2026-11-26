using Sar.Identity.Domain;

namespace Sar.Identity.Domain.Tests;

public sealed class UserProfileTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 26, 12, 0, 0, TimeSpan.Zero);
    private static readonly Guid Id = Guid.Parse("11111111-2222-3333-4444-555555555555");

    [Fact]
    public void A_provisioned_profile_is_active_with_no_roles_and_no_qualifications_at_version_one()
    {
        var profile = UserProfile.Provision(Id, "Dana", "+972501234567", Now);

        Assert.Equal(UserStatuses.Active, profile.Status);
        Assert.Empty(profile.RoleCodes);
        Assert.Empty(profile.QualificationCodes);
        Assert.Equal(1, profile.Version);
        Assert.False(profile.IsBlocked);
        Assert.Equal(Now, profile.CreatedAt);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void A_blank_display_name_is_rejected(string name) =>
        Assert.Throws<ArgumentException>(() => UserProfile.Provision(Id, name, "+972501234567", Now));

    [Fact]
    public void A_display_name_longer_than_80_characters_is_rejected() =>
        Assert.Throws<ArgumentException>(() => UserProfile.Provision(Id, new string('a', 81), "+972501234567", Now));

    [Fact]
    public void A_display_name_of_80_characters_is_accepted() =>
        Assert.Equal(80, UserProfile.Provision(Id, new string('a', 80), "+972501234567", Now).DisplayName.Length);

    [Theory]
    [InlineData("0501234567")]
    [InlineData("+0501234567")]
    [InlineData("+97250")]
    [InlineData("+9725012345678901")]
    [InlineData("+972 50 123 4567")]
    [InlineData("")]
    public void A_phone_that_is_not_e164_is_rejected(string phone)
    {
        Assert.False(ProfileRules.IsValidPhone(phone));
        Assert.Throws<ArgumentException>(() => UserProfile.Provision(Id, "Dana", phone, Now));
    }

    [Fact]
    public void An_empty_subject_is_rejected() =>
        Assert.Throws<ArgumentException>(() => UserProfile.Provision(Guid.Empty, "Dana", "+972501234567", Now));

    [Fact]
    public void Adding_a_role_increments_the_version_and_keeps_roles_sorted()
    {
        var profile = UserProfile.Provision(Id, "Dana", "+972501234567", Now, ["c2-operator"]);
        var later = Now.AddMinutes(5);

        var changed = profile.WithRoleAdded("system-administrator", later);

        Assert.Equal(2, changed.Version);
        Assert.Equal(["c2-operator", "system-administrator"], changed.RoleCodes);
        Assert.Equal(later, changed.UpdatedAt);
        Assert.Equal(Now, changed.CreatedAt);
    }

    [Fact]
    public void Adding_a_role_already_held_changes_nothing()
    {
        var profile = UserProfile.Provision(Id, "Dana", "+972501234567", Now, ["system-administrator"]);

        Assert.Same(profile, profile.WithRoleAdded("system-administrator", Now.AddHours(1)));
    }

    [Fact]
    public void Duplicate_roles_at_provisioning_are_stored_once()
    {
        var profile = UserProfile.Provision(Id, "Dana", "+972501234567", Now, ["c2-operator", "c2-operator"]);

        Assert.Single(profile.RoleCodes);
    }

}
