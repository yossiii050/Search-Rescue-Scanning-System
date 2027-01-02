using Sar.Identity.Domain;

namespace Sar.Identity.Application;

/// <summary>The outcome of <see cref="IProfileStore.ProvisionAsync"/>: the stored profile and whether this call created it.</summary>
public sealed record ProvisionResult(UserProfile Profile, bool Created);

/// <summary>
/// The profiles in the <c>identity</c> database. Every write that publishes an event commits the profile change, the audit entry, and
/// the outbox row in one transaction (ADR-0003 rule 2, ADR-0019 rule 7).
/// </summary>
public interface IProfileStore
{
    Task<UserProfile?> FindAsync(Guid userId, CancellationToken cancellationToken);

    /// <summary>The subset of <paramref name="userIds"/> that already has a profile.</summary>
    Task<IReadOnlySet<Guid>> ExistingAsync(IReadOnlyCollection<Guid> userIds, CancellationToken cancellationToken);

    /// <summary>
    /// Stores the profile and publishes <c>user-provisioned</c> in one transaction. Idempotent by user id: when a profile exists already
    /// (a concurrent first call), nothing is written or published and the existing profile is returned (ADR-0019 rule 2).
    /// </summary>
    Task<ProvisionResult> ProvisionAsync(UserProfile profile, CancellationToken cancellationToken);

    /// <summary>True when an active profile other than <paramref name="exceptUserId"/> holds one of <paramref name="roles"/>.</summary>
    Task<bool> AnyOtherActiveWithRolesAsync(Guid exceptUserId, IReadOnlyCollection<string> roles, CancellationToken cancellationToken);

    /// <summary>True when some profile holds <paramref name="role"/>.</summary>
    Task<bool> AnyWithRoleAsync(string role, CancellationToken cancellationToken);

    /// <summary>
    /// Gives the account the role in one transaction, or does nothing when a profile already holds it (several instances may start at once).
    /// Creates the profile when the user has none (event <c>user-provisioned</c>), otherwise adds the role (event <c>user-roles-changed</c>);
    /// writes the audit entry <c>admin.seeded</c> with actor <c>system</c> (ADR-0019 rule 6). Returns true when this call seeded.
    /// </summary>
    Task<bool> SeedAdministratorAsync(Guid userId, string displayName, string phone, string role, CancellationToken cancellationToken);

    /// <summary>The time until which the reconciliation has seen every Keycloak account, or null before its first complete run.</summary>
    Task<DateTimeOffset?> GetReconciledUntilAsync(CancellationToken cancellationToken);

    Task SetReconciledUntilAsync(DateTimeOffset value, CancellationToken cancellationToken);

    /// <summary>
    /// Publishes the contact details of every profile that existed before contact events, once (ICD-005 section 2.4). Returns how many.
    /// </summary>
    Task<int> PublishContactsOnceAsync(CancellationToken cancellationToken);
}
