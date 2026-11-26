using Sar.Identity.Domain;

namespace Sar.Identity.Application;

public enum ChangeStatus
{
    Ok,
    NotFound,
    VersionConflict,

    /// <summary>The change would leave no active user who can manage roles (FR-108 AC 3).</summary>
    LastAdministrator,
    UnknownRole,
    UnknownQualification,
    CodeExists,
    InvalidRequest,

    /// <summary>Keycloak is needed and does not answer; nothing was changed (ICD-005 section 1.9).</summary>
    KeycloakUnavailable,
}

/// <summary>Details of a <c>concurrency.version-conflict</c> (ADR-0015 rule 3).</summary>
public sealed record VersionConflict(long CurrentVersion, DateTimeOffset ChangedAt, string ChangedBy);

/// <summary>Result of an administrative change. <see cref="Value"/> holds the offending code for the 422 statuses.</summary>
public sealed record ChangeResult(ChangeStatus Status, UserProfile? Profile = null, VersionConflict? Conflict = null, string? Value = null)
{
    public static ChangeResult Of(ChangeStatus status) => new(status);
}

public sealed record CatalogChangeResult(ChangeStatus Status, QualificationCatalog? Catalog = null, string? Value = null);

/// <summary>Administrative writes. Every method commits the change, its audit entry, and its event in one transaction (ADR-0003 rule 2, FR-115 AC 1).</summary>
public interface IAdministrationStore
{
    /// <summary>
    /// Replaces the global roles. <paramref name="administratorRoles"/> are the roles that grant <c>users.roles.manage</c>: the change is refused
    /// when it takes the last one from the last active user who holds one (serialized by a lock, so two concurrent changes cannot both pass).
    /// </summary>
    Task<ChangeResult> ReplaceRolesAsync(Guid userId, IReadOnlyList<string> roles, long expectedVersion, string actor, IReadOnlyCollection<string> administratorRoles, CancellationToken cancellationToken);

    /// <summary>Replaces the qualification tags; every code must be in the catalog. <paramref name="tlQualifiedRevokedWhileAppointed"/> goes into the event (FR-110 AC 2).</summary>
    Task<ChangeResult> ReplaceQualificationsAsync(Guid userId, IReadOnlyList<string> codes, long expectedVersion, string actor, bool tlQualifiedRevokedWhileAppointed, CancellationToken cancellationToken);

    /// <summary>
    /// Blocks or unblocks the user: status, <c>user-blocked</c> or <c>user-unblocked</c> event, audit entry, and (for a block) the
    /// <c>session-revoked</c> security event in one transaction. Blocking the last active holder of an administrator role is refused
    /// (<see cref="ChangeStatus.LastAdministrator"/>); it takes the same lock as role changes.
    /// </summary>
    Task<ChangeResult> SetBlockedAsync(Guid userId, bool blocked, long expectedVersion, string actor, IReadOnlyCollection<string> administratorRoles, CancellationToken cancellationToken);

    /// <summary>
    /// Records a credential reset that Keycloak has already carried out: audit entry (no credential) and the <c>session-revoked</c> security
    /// event. There is no version check, because the password cannot be taken back; the profile and its version do not change.
    /// </summary>
    Task<ChangeResult> RecordCredentialResetAsync(Guid userId, string actor, CancellationToken cancellationToken);

    Task<QualificationCatalog> GetCatalogAsync(CancellationToken cancellationToken);

    Task<CatalogChangeResult> AddTagAsync(QualificationTag tag, string actor, CancellationToken cancellationToken);
}

/// <summary>Whether a user is currently an appointed Team Leader (FR-110 AC 2). Appointments belong to <c>operations</c> and arrive in Sprint 6.</summary>
public interface ITeamLeaderAppointments
{
    Task<bool> IsAppointedAsync(Guid userId, CancellationToken cancellationToken);
}
