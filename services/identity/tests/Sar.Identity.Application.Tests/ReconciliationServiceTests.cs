using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using Sar.Identity.Application;

namespace Sar.Identity.Application.Tests;

public sealed class ReconciliationServiceTests
{
    private readonly FakeKeycloak _keycloak = new();
    private readonly FakeProfileStore _profiles = new();
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2026, 11, 26, 12, 0, 0, TimeSpan.Zero));

    private ReconciliationService Service()
    {
        var provisioning = new ProvisioningService(_profiles, _keycloak, _time, NullLogger<ProvisioningService>.Instance);
        return new ReconciliationService(_keycloak, _profiles, provisioning, Options.Create(new ReconciliationOptions()), _time, NullLogger<ReconciliationService>.Instance);
    }

    private KeycloakUser Register(DateTimeOffset createdAt, string? phone = "+972501234567")
    {
        var user = new KeycloakUser(Guid.NewGuid(), "u" + Guid.NewGuid().ToString("N")[..6], true, "Name", phone, createdAt);
        _keycloak.Users[user.Id] = user;
        return user;
    }

    [Fact]
    public async Task A_registered_user_who_never_called_identity_is_provisioned()
    {
        var user = Register(_time.GetUtcNow().AddMinutes(-1));

        var created = await Service().RunAsync(CancellationToken.None);

        Assert.Equal(1, created);
        Assert.Contains(user.Id, _profiles.Profiles.Keys);
    }

    [Fact]
    public async Task A_user_who_has_a_profile_is_not_provisioned_again()
    {
        Register(_time.GetUtcNow());
        await Service().RunAsync(CancellationToken.None);

        var created = await Service().RunAsync(CancellationToken.None);

        Assert.Equal(0, created);
        Assert.Equal(1, _profiles.Published);
    }

    [Fact]
    public async Task The_first_run_looks_at_every_account_and_records_a_checkpoint()
    {
        Register(_time.GetUtcNow().AddDays(-30));

        var created = await Service().RunAsync(CancellationToken.None);

        Assert.Equal(1, created);
        Assert.Equal(_time.GetUtcNow(), _profiles.Checkpoint);
    }

    [Fact]
    public async Task A_later_run_skips_accounts_older_than_the_overlap_before_the_checkpoint()
    {
        _profiles.Checkpoint = _time.GetUtcNow();
        var old = Register(_time.GetUtcNow().AddMinutes(-30));
        var inOverlap = Register(_time.GetUtcNow().AddMinutes(-5));

        await Service().RunAsync(CancellationToken.None);

        Assert.DoesNotContain(old.Id, _profiles.Profiles.Keys);
        Assert.Contains(inOverlap.Id, _profiles.Profiles.Keys);
    }

    [Fact]
    public async Task When_Keycloak_is_down_the_run_fails_and_the_checkpoint_stays()
    {
        Register(_time.GetUtcNow());
        var checkpoint = _time.GetUtcNow().AddMinutes(-5);
        _profiles.Checkpoint = checkpoint;
        _keycloak.Down = true;

        await Assert.ThrowsAsync<KeycloakUnavailableException>(() => Service().RunAsync(CancellationToken.None));

        Assert.Equal(checkpoint, _profiles.Checkpoint);
        Assert.Empty(_profiles.Profiles);
    }

    [Fact]
    public async Task An_account_without_a_phone_is_skipped_and_the_others_are_provisioned()
    {
        Register(_time.GetUtcNow(), phone: null);
        var good = Register(_time.GetUtcNow());

        var created = await Service().RunAsync(CancellationToken.None);

        Assert.Equal(1, created);
        Assert.Contains(good.Id, _profiles.Profiles.Keys);
    }
}
