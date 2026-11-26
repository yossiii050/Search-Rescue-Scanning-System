namespace Sar.Identity.Domain;

/// <summary>
/// The domain profile of a user (ADR-0007 rule 7, ADR-0019): display name, phone, status, global roles, and qualification tags. Keycloak
/// keeps the credentials; the profile is created once per Keycloak <c>sub</c> (ADR-0019 rule 2). The profile is immutable: a change
/// returns a copy with the next <see cref="Version"/> (ADR-0015).
/// </summary>
public sealed record UserProfile
{
    /// <summary>The Keycloak <c>sub</c>.</summary>
    public required Guid UserId { get; init; }

    public required string DisplayName { get; init; }

    /// <summary>E.164.</summary>
    public required string Phone { get; init; }

    public string Status { get; init; } = UserStatuses.Active;

    public IReadOnlyList<string> RoleCodes { get; init; } = [];

    /// <summary>Qualification tag codes held; the trust level is derived from them (FR-111).</summary>
    public IReadOnlyList<string> QualificationCodes { get; init; } = [];

    /// <summary>Optimistic concurrency version, starting at 1 (ADR-0015).</summary>
    public long Version { get; init; } = 1;

    public required DateTimeOffset CreatedAt { get; init; }

    public required DateTimeOffset UpdatedAt { get; init; }

    /// <summary>The actor of the last change (ICD-005 section 1.8), for the conflict details of ADR-0015; null for a profile nobody has changed since it was provisioned.</summary>
    public string? ChangedBy { get; init; }

    public bool IsBlocked => Status != UserStatuses.Active;

    /// <summary>
    /// A new profile: Active, version 1, no qualifications (Casual, FR-101 AC 1, FR-111). <paramref name="roles"/> is empty for a registered
    /// user and holds the System Administrator role for the seeded administrator (FR-104).
    /// </summary>
    public static UserProfile Provision(Guid userId, string displayName, string phone, DateTimeOffset now, IEnumerable<string>? roles = null)
    {
        if (userId == Guid.Empty)
        {
            throw new ArgumentException("A profile needs the Keycloak subject.", nameof(userId));
        }

        if (!ProfileRules.IsValidDisplayName(displayName))
        {
            throw new ArgumentException("The display name is empty or too long.", nameof(displayName));
        }

        if (!ProfileRules.IsValidPhone(phone))
        {
            throw new ArgumentException("The phone number is not E.164.", nameof(phone));
        }

        return new UserProfile
        {
            UserId = userId,
            DisplayName = displayName,
            Phone = phone,
            RoleCodes = [.. (roles ?? []).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)],
            CreatedAt = now,
            UpdatedAt = now,
        };
    }

    public bool HasRole(string role) => RoleCodes.Contains(role, StringComparer.Ordinal);

    /// <summary>The profile with <paramref name="role"/> added and the next version; the same profile when the role is already held.</summary>
    public UserProfile WithRoleAdded(string role, DateTimeOffset now)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(role);
        return HasRole(role)
            ? this
            : this with
            {
                RoleCodes = [.. RoleCodes.Append(role).Order(StringComparer.Ordinal)],
                Version = Version + 1,
                UpdatedAt = now,
            };
    }

    /// <summary>The profile with exactly these roles (sorted, no duplicates) and the next version; the same profile when the set does not change.</summary>
    public UserProfile WithRoles(IEnumerable<string> roles, string actor, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(roles);
        var next = roles.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
        return next.SequenceEqual(RoleCodes, StringComparer.Ordinal) ? this : this with { RoleCodes = next, Version = Version + 1, UpdatedAt = now, ChangedBy = actor };
    }

    /// <summary>The profile with exactly these qualification codes and the next version; the same profile when the set does not change.</summary>
    public UserProfile WithQualifications(IEnumerable<string> codes, string actor, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(codes);
        var next = codes.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
        return next.SequenceEqual(QualificationCodes, StringComparer.Ordinal) ? this : this with { QualificationCodes = next, Version = Version + 1, UpdatedAt = now, ChangedBy = actor };
    }

    /// <summary>The profile with the status and the next version; the same profile when it already has the status.</summary>
    public UserProfile WithStatus(string status, string actor, DateTimeOffset now) =>
        Status == status ? this : this with { Status = status, Version = Version + 1, UpdatedAt = now, ChangedBy = actor };
}
