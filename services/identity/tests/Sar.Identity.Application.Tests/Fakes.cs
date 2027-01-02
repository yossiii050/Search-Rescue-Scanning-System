using System.Runtime.CompilerServices;
using Sar.Identity.Application;
using Sar.Identity.Domain;

namespace Sar.Identity.Application.Tests;

internal sealed class FakeKeycloak : IKeycloakAdmin
{
    public Dictionary<Guid, KeycloakUser> Users { get; } = [];

    public bool Down { get; set; }

    public bool FailRevoke { get; set; }

    public int Created { get; private set; }

    public NewKeycloakUser? LastCreated { get; private set; }

    public Task<KeycloakUser?> GetUserAsync(Guid id, CancellationToken cancellationToken)
    {
        Check();
        return Task.FromResult(Users.GetValueOrDefault(id));
    }

    public Task<KeycloakUser?> FindByUsernameAsync(string username, CancellationToken cancellationToken)
    {
        Check();
        return Task.FromResult(Users.Values.SingleOrDefault(u => u.Username == username));
    }

    public Task<KeycloakUser> CreateUserAsync(NewKeycloakUser user, CancellationToken cancellationToken)
    {
        Check();
        Created++;
        LastCreated = user;
        var created = new KeycloakUser(Guid.NewGuid(), user.Username, true, user.DisplayName, user.Phone, DateTimeOffset.UtcNow);
        Users[created.Id] = created;
        return Task.FromResult(created);
    }

    public List<KeycloakEvent> Events { get; } = [];

    public async IAsyncEnumerable<KeycloakEvent> ListEventsAsync(DateTimeOffset since, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        Check();
        foreach (var e in Events.Where(e => e.Time >= since).OrderByDescending(e => e.Time).ToList())
        {
            yield return e;
            await Task.Yield();
        }
    }

    public Dictionary<Guid, bool> Enabled { get; } = [];

    public List<string> Calls { get; } = [];

    public Dictionary<Guid, string> Passwords { get; } = [];

    public Task<bool> SetEnabledAsync(Guid id, bool enabled, CancellationToken cancellationToken)
    {
        Check();
        Calls.Add(enabled ? "enable" : "disable");
        Enabled[id] = enabled;
        return Task.FromResult(Users.ContainsKey(id));
    }

    public Task<bool> RevokeSessionsAsync(Guid id, CancellationToken cancellationToken)
    {
        Check();
        if (FailRevoke)
        {
            throw new KeycloakUnavailableException("revoke failed");
        }

        Calls.Add("revoke");
        return Task.FromResult(Users.ContainsKey(id));
    }

    public Task<bool> SetTemporaryPasswordAsync(Guid id, string password, CancellationToken cancellationToken)
    {
        Check();
        Calls.Add("password");
        Passwords[id] = password;
        return Task.FromResult(Users.ContainsKey(id));
    }

    public async IAsyncEnumerable<KeycloakUser> ListUsersAsync([EnumeratorCancellation] CancellationToken cancellationToken)
    {
        Check();
        foreach (var user in Users.Values.ToList())
        {
            yield return user;
            await Task.Yield();
        }
    }

    private void Check()
    {
        if (Down)
        {
            throw new KeycloakUnavailableException("down");
        }
    }
}

internal sealed class FakeProfileStore : IProfileStore
{
    public Dictionary<Guid, UserProfile> Profiles { get; } = [];

    public DateTimeOffset? Checkpoint { get; set; }

    public int Published { get; private set; }

    public int SeedCalls { get; private set; }

    public Task<UserProfile?> FindAsync(Guid userId, CancellationToken cancellationToken) => Task.FromResult(Profiles.GetValueOrDefault(userId));

    public Task<IReadOnlySet<Guid>> ExistingAsync(IReadOnlyCollection<Guid> userIds, CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlySet<Guid>>(userIds.Where(Profiles.ContainsKey).ToHashSet());

    public Task<ProvisionResult> ProvisionAsync(UserProfile profile, CancellationToken cancellationToken)
    {
        if (Profiles.TryGetValue(profile.UserId, out var existing))
        {
            return Task.FromResult(new ProvisionResult(existing, false));
        }

        Profiles[profile.UserId] = profile;
        Published++;
        return Task.FromResult(new ProvisionResult(profile, true));
    }

    public Task<bool> AnyOtherActiveWithRolesAsync(Guid exceptUserId, IReadOnlyCollection<string> roles, CancellationToken cancellationToken) =>
        Task.FromResult(Profiles.Values.Any(p => p.UserId != exceptUserId && !p.IsBlocked && p.RoleCodes.Any(roles.Contains)));

    public Task<bool> AnyWithRoleAsync(string role, CancellationToken cancellationToken) => Task.FromResult(Profiles.Values.Any(p => p.HasRole(role)));

    public Task<bool> SeedAdministratorAsync(Guid userId, string displayName, string phone, string role, CancellationToken cancellationToken)
    {
        SeedCalls++;
        if (Profiles.Values.Any(p => p.HasRole(role)))
        {
            return Task.FromResult(false);
        }

        Profiles[userId] = Profiles.TryGetValue(userId, out var existing)
            ? existing.WithRoleAdded(role, DateTimeOffset.UtcNow)
            : UserProfile.Provision(userId, displayName, phone, DateTimeOffset.UtcNow, [role]);
        return Task.FromResult(true);
    }

    public Task<int> PublishContactsOnceAsync(CancellationToken cancellationToken) => Task.FromResult(0);

    public Task<DateTimeOffset?> GetReconciledUntilAsync(CancellationToken cancellationToken) => Task.FromResult(Checkpoint);

    public Task SetReconciledUntilAsync(DateTimeOffset value, CancellationToken cancellationToken)
    {
        Checkpoint = value;
        return Task.CompletedTask;
    }
}
