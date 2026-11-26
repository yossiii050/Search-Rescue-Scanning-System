using System.Collections.Concurrent;

namespace Sar.Authorization.Identity;

/// <summary>
/// The identity read model of a service (ICD-005 section 3, ADR-0002): users, global roles, qualifications, and the blocked flag, kept
/// in the service's own storage. The newest <see cref="UserAuthState.Version"/> per user wins, so applying events twice or out of order
/// gives the same state, and replaying the <c>IDENTITY</c> stream rebuilds it.
/// </summary>
public interface IIdentityStore
{
    /// <summary>The state of a user, or null when the user is unknown (an unknown user has no capabilities).</summary>
    ValueTask<UserAuthState?> GetAsync(Guid userId, CancellationToken cancellationToken);

    /// <summary>Stores the state when its version is higher than the stored one. Returns false for a duplicate or an older version.</summary>
    ValueTask<bool> ApplyAsync(UserAuthState state, CancellationToken cancellationToken);
}

/// <summary>In-memory store for tests and the Development environment. Services use <see cref="NpgsqlIdentityStore"/>.</summary>
public sealed class InMemoryIdentityStore : IIdentityStore
{
    private readonly ConcurrentDictionary<Guid, UserAuthState> _users = new();

    public ValueTask<UserAuthState?> GetAsync(Guid userId, CancellationToken cancellationToken) =>
        ValueTask.FromResult(_users.TryGetValue(userId, out var state) ? state : null);

    public ValueTask<bool> ApplyAsync(UserAuthState state, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(state);
        var applied = false;
        _users.AddOrUpdate(
            state.UserId,
            _ =>
            {
                applied = true;
                return state;
            },
            (_, current) =>
            {
                applied = state.Version > current.Version;
                return applied ? state : current;
            });
        return ValueTask.FromResult(applied);
    }
}
