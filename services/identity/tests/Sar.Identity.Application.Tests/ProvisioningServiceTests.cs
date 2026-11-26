using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using Sar.Identity.Application;

namespace Sar.Identity.Application.Tests;

public sealed class ProvisioningServiceTests
{
    private readonly FakeKeycloak _keycloak = new();
    private readonly FakeProfileStore _profiles = new();
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2026, 11, 26, 12, 0, 0, TimeSpan.Zero));

    private ProvisioningService Service() => new(_profiles, _keycloak, _time, NullLogger<ProvisioningService>.Instance);

    private KeycloakUser Registered(string? displayName = "Dana", string? phone = "+972501234567")
    {
        var user = new KeycloakUser(Guid.NewGuid(), "dana", true, displayName, phone, _time.GetUtcNow());
        _keycloak.Users[user.Id] = user;
        return user;
    }

    [Fact]
    public async Task The_first_call_creates_a_casual_profile_with_no_roles()
    {
        var user = Registered();

        var result = await Service().GetOrProvisionAsync(user.Id, CancellationToken.None);

        Assert.Equal(ProvisioningStatus.Ready, result.Status);
        Assert.True(result.Created);
        Assert.Equal("Dana", result.Profile!.DisplayName);
        Assert.Empty(result.Profile.RoleCodes);
        Assert.Empty(result.Profile.QualificationCodes);
        Assert.Equal(1, _profiles.Published);
    }

    [Fact]
    public async Task A_second_call_does_not_provision_again()
    {
        var user = Registered();
        await Service().GetOrProvisionAsync(user.Id, CancellationToken.None);

        var second = await Service().GetOrProvisionAsync(user.Id, CancellationToken.None);

        Assert.False(second.Created);
        Assert.Equal(1, _profiles.Published);
    }

    [Fact]
    public async Task A_provisioned_user_is_served_while_Keycloak_is_down()
    {
        var user = Registered();
        await Service().GetOrProvisionAsync(user.Id, CancellationToken.None);
        _keycloak.Down = true;

        var result = await Service().GetOrProvisionAsync(user.Id, CancellationToken.None);

        Assert.Equal(ProvisioningStatus.Ready, result.Status);
    }

    [Fact]
    public async Task A_user_without_a_profile_is_reported_unavailable_while_Keycloak_is_down()
    {
        var user = Registered();
        _keycloak.Down = true;

        var result = await Service().GetOrProvisionAsync(user.Id, CancellationToken.None);

        Assert.Equal(ProvisioningStatus.KeycloakUnavailable, result.Status);
        Assert.Empty(_profiles.Profiles);
    }

    [Fact]
    public async Task An_unknown_subject_is_not_found()
    {
        var result = await Service().GetOrProvisionAsync(Guid.NewGuid(), CancellationToken.None);

        Assert.Equal(ProvisioningStatus.NotFound, result.Status);
        Assert.Empty(_profiles.Profiles);
    }

    [Theory]
    [InlineData(null, "+972501234567")]
    [InlineData("Dana", null)]
    [InlineData("Dana", "0501234567")]
    [InlineData("", "+972501234567")]
    public async Task An_account_without_valid_registration_data_is_not_provisioned(string? displayName, string? phone)
    {
        var user = Registered(displayName, phone);

        var result = await Service().GetOrProvisionAsync(user.Id, CancellationToken.None);

        Assert.Equal(ProvisioningStatus.NotFound, result.Status);
        Assert.Empty(_profiles.Profiles);
    }
}
