using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Sar.Identity.Application;
using Sar.Identity.Domain;

namespace Sar.Identity.Application.Tests;

public sealed class InitialAdministratorServiceTests
{
    private readonly FakeKeycloak _keycloak = new();
    private readonly FakeProfileStore _profiles = new();

    private InitialAdministratorService Service(InitialAdministratorOptions? options = null) =>
        new(_keycloak, _profiles, Options.Create(options ?? Configured()), NullLogger<InitialAdministratorService>.Instance);

    private static InitialAdministratorOptions Configured() => new()
    {
        Username = "admin1",
        DisplayName = "Admin One",
        Phone = "+972500000001",
        TemporaryPassword = "Temp-Password-1",
        Role = "system-administrator",
    };

    [Fact]
    public async Task On_an_empty_deployment_the_account_is_created_with_a_temporary_password_and_gets_the_role()
    {
        var outcome = await Service().EnsureAsync(CancellationToken.None);

        Assert.Equal(InitialAdministratorOutcome.Seeded, outcome);
        Assert.Equal(1, _keycloak.Created);
        Assert.Equal("Temp-Password-1", _keycloak.LastCreated!.TemporaryPassword);
        Assert.Single(_profiles.Profiles.Values, p => p.HasRole("system-administrator"));
    }

    [Fact]
    public async Task A_second_run_creates_no_second_administrator_and_no_second_account()
    {
        await Service().EnsureAsync(CancellationToken.None);

        var outcome = await Service().EnsureAsync(CancellationToken.None);

        Assert.Equal(InitialAdministratorOutcome.AlreadyExists, outcome);
        Assert.Equal(1, _keycloak.Created);
        Assert.Single(_profiles.Profiles);
    }

    [Fact]
    public async Task An_existing_keycloak_account_is_reused_and_not_created_again()
    {
        var existing = new KeycloakUser(Guid.NewGuid(), "admin1", true, "Admin One", "+972500000001", DateTimeOffset.UtcNow);
        _keycloak.Users[existing.Id] = existing;

        var outcome = await Service().EnsureAsync(CancellationToken.None);

        Assert.Equal(InitialAdministratorOutcome.Seeded, outcome);
        Assert.Equal(0, _keycloak.Created);
        Assert.True(_profiles.Profiles[existing.Id].HasRole("system-administrator"));
    }

    [Fact]
    public async Task An_administrator_who_already_exists_under_another_account_is_left_alone()
    {
        var other = UserProfile.Provision(Guid.NewGuid(), "Other", "+972500000002", DateTimeOffset.UtcNow, ["system-administrator"]);
        _profiles.Profiles[other.UserId] = other;

        var outcome = await Service().EnsureAsync(CancellationToken.None);

        Assert.Equal(InitialAdministratorOutcome.AlreadyExists, outcome);
        Assert.Equal(0, _keycloak.Created);
    }

    [Fact]
    public async Task Nothing_happens_when_no_account_is_configured()
    {
        var outcome = await Service(new InitialAdministratorOptions()).EnsureAsync(CancellationToken.None);

        Assert.Equal(InitialAdministratorOutcome.NotConfigured, outcome);
        Assert.Equal(0, _keycloak.Created);
        Assert.Empty(_profiles.Profiles);
    }

    [Fact]
    public async Task When_Keycloak_is_down_nothing_is_seeded()
    {
        _keycloak.Down = true;

        await Assert.ThrowsAsync<KeycloakUnavailableException>(() => Service().EnsureAsync(CancellationToken.None));

        Assert.Empty(_profiles.Profiles);
    }

    [Fact]
    public void A_configured_account_needs_a_valid_phone_and_a_long_enough_password()
    {
        var validator = new InitialAdministratorOptionsValidator();

        Assert.True(validator.Validate(null, Configured()).Succeeded);
        Assert.True(validator.Validate(null, new InitialAdministratorOptions()).Succeeded);
        var bad = validator.Validate(null, new InitialAdministratorOptions { Username = "a", Phone = "050", TemporaryPassword = "short" });
        Assert.True(bad.Failed);
        Assert.Contains(bad.Failures!, f => f.Contains("Sar:Identity:InitialAdministrator:Phone", StringComparison.Ordinal));
        Assert.Contains(bad.Failures!, f => f.Contains("Sar:Identity:InitialAdministrator:TemporaryPassword", StringComparison.Ordinal));
        Assert.Contains(bad.Failures!, f => f.Contains("Sar:Identity:InitialAdministrator:Role", StringComparison.Ordinal));
    }
}
