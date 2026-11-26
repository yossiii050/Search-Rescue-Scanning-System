namespace Sar.Identity.Application;

/// <summary>An account of the Keycloak realm as <c>identity</c> needs it (ADR-0019 rule 2). Credentials are never read.</summary>
/// <param name="Id">The Keycloak <c>sub</c>.</param>
/// <param name="DisplayName">The <c>displayName</c> user attribute; null when the account has none.</param>
/// <param name="Phone">The <c>phone</c> user attribute (E.164); null when the account has none.</param>
public sealed record KeycloakUser(Guid Id, string Username, bool Enabled, string? DisplayName, string? Phone, DateTimeOffset CreatedAt);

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
