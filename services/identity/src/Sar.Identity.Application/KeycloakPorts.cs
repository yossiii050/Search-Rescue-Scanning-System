namespace Sar.Identity.Application;

/// <summary>An account of the Keycloak realm as <c>identity</c> needs it (ADR-0019 rule 2). Credentials are never read.</summary>
/// <param name="Id">The Keycloak <c>sub</c>.</param>
/// <param name="DisplayName">The <c>displayName</c> user attribute; null when the account has none.</param>
/// <param name="Phone">The <c>phone</c> user attribute (E.164); null when the account has none.</param>
public sealed record KeycloakUser(Guid Id, string Username, bool Enabled, string? DisplayName, string? Phone, DateTimeOffset CreatedAt);

/// <summary>A Keycloak event. <see cref="Id"/> is the Keycloak event id when it has one; the puller derives a stable key otherwise.</summary>
public sealed record KeycloakEvent(string? Id, DateTimeOffset Time, string Type, Guid? UserId, string? ClientId, string? IpAddress, string? Error);

/// <summary>A realm account to create, with a temporary password that Keycloak forces the user to change at the first login (ADR-0019 rule 6).</summary>
public sealed record NewKeycloakUser(string Username, string DisplayName, string Phone, string TemporaryPassword);

/// <summary>The Keycloak admin API as <c>identity</c> uses it (ADR-0007 rule 7): the only door to Keycloak, wrapped by one typed client.</summary>
public interface IKeycloakAdmin
{
    /// <summary>The account with this subject, or null when the realm has none.</summary>
    /// <exception cref="KeycloakUnavailableException">Keycloak does not answer.</exception>
    Task<KeycloakUser?> GetUserAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>The account with exactly this username, or null.</summary>
    Task<KeycloakUser?> FindByUsernameAsync(string username, CancellationToken cancellationToken);

    /// <summary>Creates an enabled account; when the username is taken (a concurrent start), returns the existing account.</summary>
    Task<KeycloakUser> CreateUserAsync(NewKeycloakUser user, CancellationToken cancellationToken);

    /// <summary>
    /// The login-related events (login, failed login, lockout, failed refresh, client login) of the realm since <paramref name="since"/>, newest first
    /// (ADR-0019 rule 10). Keycloak keeps them for 7 days. Credentials, tokens, and event details are never read into the result.
    /// </summary>
    IAsyncEnumerable<KeycloakEvent> ListEventsAsync(DateTimeOffset since, CancellationToken cancellationToken);

    /// <summary>Enables or disables the account (FR-113). False when the realm has no such account.</summary>
    Task<bool> SetEnabledAsync(Guid id, bool enabled, CancellationToken cancellationToken);

    /// <summary>Ends every session and revokes the refresh tokens of the account (FR-113 AC 1, FR-117). False when the realm has no such account.</summary>
    Task<bool> RevokeSessionsAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>Sets a temporary password; Keycloak requires the user to change it at the next login (FR-117). The old password stops working at once. False when the realm has no such account.</summary>
    Task<bool> SetTemporaryPasswordAsync(Guid id, string password, CancellationToken cancellationToken);

    /// <summary>Every account of the realm, page by page.</summary>
    IAsyncEnumerable<KeycloakUser> ListUsersAsync(CancellationToken cancellationToken);
}

/// <summary>Keycloak could not be reached or answered with a server error. Mutations that need it change nothing (ICD-005 section 1.9).</summary>
public sealed class KeycloakUnavailableException : Exception
{
    public KeycloakUnavailableException()
    {
    }

    public KeycloakUnavailableException(string message)
        : base(message)
    {
    }

    public KeycloakUnavailableException(string message, Exception innerException)
        : base(message, innerException)
    {
    }
}
