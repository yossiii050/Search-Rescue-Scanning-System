using Microsoft.Extensions.Logging;
using Sar.Identity.Domain;

namespace Sar.Identity.Application;

/// <summary>Outcome of <see cref="ProvisioningService.GetOrProvisionAsync"/>.</summary>
public enum ProvisioningStatus
{
    /// <summary>The profile exists (found, or created by this call).</summary>
    Ready,

    /// <summary>The subject is not a registered user: Keycloak has no such account, or the account has no valid registration data.</summary>
    NotFound,

    /// <summary>The profile does not exist yet and Keycloak, which would provide the registration data, does not answer (ICD-005 section 1.9).</summary>
    KeycloakUnavailable,
}

public sealed record ProvisioningResult(ProvisioningStatus Status, UserProfile? Profile = null, bool Created = false);

/// <summary>
/// Creates the domain profile of a registered user once (ADR-0019 rule 2): the first authenticated call reads <c>displayName</c> and <c>phone</c>
/// from Keycloak, creates a Casual profile with no roles, and publishes <c>user-provisioned</c>. A user that has a profile is served from the
/// <c>identity</c> database alone, so a Keycloak outage does not affect a provisioned user (S4-05 AC 4).
/// </summary>
public sealed partial class ProvisioningService(IProfileStore profiles, IKeycloakAdmin keycloak, TimeProvider time, ILogger<ProvisioningService> logger)
{
    public async Task<ProvisioningResult> GetOrProvisionAsync(Guid userId, CancellationToken cancellationToken)
    {
        var existing = await profiles.FindAsync(userId, cancellationToken).ConfigureAwait(false);
        if (existing is not null)
        {
            return new ProvisioningResult(ProvisioningStatus.Ready, existing);
        }

        KeycloakUser? account;
        try
        {
            account = await keycloak.GetUserAsync(userId, cancellationToken).ConfigureAwait(false);
        }
        catch (KeycloakUnavailableException error)
        {
            LogKeycloakUnavailable(error);
            return new ProvisioningResult(ProvisioningStatus.KeycloakUnavailable);
        }

        var result = await ProvisionAsync(account, cancellationToken).ConfigureAwait(false);
        return result is null ? new ProvisioningResult(ProvisioningStatus.NotFound) : new ProvisioningResult(ProvisioningStatus.Ready, result.Profile, result.Created);
    }

    /// <summary>Provisions a Keycloak account that has no profile. Null when the account has no valid display name or phone.</summary>
    public async Task<ProvisionResult?> ProvisionAsync(KeycloakUser? account, CancellationToken cancellationToken)
    {
        if (account is null)
        {
            return null;
        }

        if (!ProfileRules.IsValidDisplayName(account.DisplayName) || !ProfileRules.IsValidPhone(account.Phone))
        {
            LogIncompleteAccount(account.Id);
            return null;
        }

        var profile = UserProfile.Provision(account.Id, account.DisplayName!, account.Phone!, time.GetUtcNow());
        var result = await profiles.ProvisionAsync(profile, cancellationToken).ConfigureAwait(false);
        if (result.Created)
        {
            LogProvisioned(result.Profile.UserId);
        }

        return result;
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Keycloak is unavailable; a user without a profile cannot be provisioned now")]
    private partial void LogKeycloakUnavailable(Exception error);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Account {UserId} has no valid display name or phone and is not provisioned")]
    private partial void LogIncompleteAccount(Guid userId);

    [LoggerMessage(Level = LogLevel.Information, Message = "Provisioned the profile of user {UserId}")]
    private partial void LogProvisioned(Guid userId);
}
