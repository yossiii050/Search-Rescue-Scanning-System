using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Identity.Domain;

namespace Sar.Identity.Application;

/// <summary>
/// Block, unblock, and credential reset (FR-113, FR-117, ADR-0019 rules 7 and 8). Keycloak is changed first, so a Keycloak outage changes nothing
/// (<see cref="ChangeStatus.KeycloakUnavailable"/>); then the profile change, the audit entry, and the event commit in one transaction. If that
/// commit is refused, the Keycloak change is undone.
/// </summary>
public sealed partial class UserLifecycleService(
    IKeycloakAdmin keycloak,
    IProfileStore profiles,
    IAdministrationStore store,
    UserAdministrationService administration,
    ILogger<UserLifecycleService> logger)
{
    public async Task<ChangeResult> BlockAsync(Guid userId, long expectedVersion, string actor, CancellationToken cancellationToken)
    {
        var early = await CheckAsync(userId, expectedVersion, cancellationToken).ConfigureAwait(false);
        if (early.Result is not null)
        {
            return early.Result;
        }

        if (early.Profile!.IsBlocked)
        {
            return new ChangeResult(ChangeStatus.Ok, early.Profile);
        }

        try
        {
            // Disabled first, then the sessions: the user cannot log in again while the old sessions are being ended (FR-113 AC 1).
            await keycloak.SetEnabledAsync(userId, false, cancellationToken).ConfigureAwait(false);
            await keycloak.RevokeSessionsAsync(userId, cancellationToken).ConfigureAwait(false);
        }
        catch (KeycloakUnavailableException error)
        {
            LogKeycloakFailed(error, "block");
            return ChangeResult.Of(ChangeStatus.KeycloakUnavailable);
        }

        var result = await store.SetBlockedAsync(userId, true, expectedVersion, actor, administration.AdministratorRoles, cancellationToken).ConfigureAwait(false);
        if (result.Status != ChangeStatus.Ok)
        {
            await UndoAsync(userId, enabled: true, cancellationToken).ConfigureAwait(false);
        }

        return result;
    }

    public async Task<ChangeResult> UnblockAsync(Guid userId, long expectedVersion, string actor, CancellationToken cancellationToken)
    {
        var early = await CheckAsync(userId, expectedVersion, cancellationToken).ConfigureAwait(false);
        if (early.Result is not null)
        {
            return early.Result;
        }

        if (!early.Profile!.IsBlocked)
        {
            return new ChangeResult(ChangeStatus.Ok, early.Profile);
        }

        try
        {
            await keycloak.SetEnabledAsync(userId, true, cancellationToken).ConfigureAwait(false);
        }
        catch (KeycloakUnavailableException error)
        {
            LogKeycloakFailed(error, "unblock");
            return ChangeResult.Of(ChangeStatus.KeycloakUnavailable);
        }

        var result = await store.SetBlockedAsync(userId, false, expectedVersion, actor, administration.AdministratorRoles, cancellationToken).ConfigureAwait(false);
        if (result.Status != ChangeStatus.Ok)
        {
            await UndoAsync(userId, enabled: false, cancellationToken).ConfigureAwait(false);
        }

        return result;
    }

    /// <summary>Sets a temporary password, requires the update-password action, and ends the sessions (FR-117). The password is passed to Keycloak and never stored, returned, or logged.</summary>
    public async Task<ChangeResult> ResetCredentialsAsync(Guid userId, string temporaryPassword, long expectedVersion, string actor, CancellationToken cancellationToken)
    {
        if (temporaryPassword is not { Length: >= 8 and <= 128 })
        {
            return ChangeResult.Of(ChangeStatus.InvalidRequest);
        }

        var early = await CheckAsync(userId, expectedVersion, cancellationToken).ConfigureAwait(false);
        if (early.Result is not null)
        {
            return early.Result;
        }

        try
        {
            if (!await keycloak.SetTemporaryPasswordAsync(userId, temporaryPassword, cancellationToken).ConfigureAwait(false))
            {
                return ChangeResult.Of(ChangeStatus.NotFound);
            }

            await keycloak.RevokeSessionsAsync(userId, cancellationToken).ConfigureAwait(false);
        }
        catch (KeycloakUnavailableException error)
        {
            LogKeycloakFailed(error, "credential reset");
            return ChangeResult.Of(ChangeStatus.KeycloakUnavailable);
        }

        return await store.RecordCredentialResetAsync(userId, expectedVersion, actor, cancellationToken).ConfigureAwait(false);
    }

    private async Task<(ChangeResult? Result, UserProfile? Profile)> CheckAsync(Guid userId, long expectedVersion, CancellationToken cancellationToken)
    {
        if (expectedVersion < 1)
        {
            return (ChangeResult.Of(ChangeStatus.InvalidRequest), null);
        }

        var profile = await profiles.FindAsync(userId, cancellationToken).ConfigureAwait(false);
        if (profile is null)
        {
            return (ChangeResult.Of(ChangeStatus.NotFound), null);
        }

        return profile.Version == expectedVersion
            ? (null, profile)
            : (new ChangeResult(ChangeStatus.VersionConflict, profile, new VersionConflict(profile.Version, profile.UpdatedAt, profile.ChangedBy ?? "system")), null);
    }

    private async Task UndoAsync(Guid userId, bool enabled, CancellationToken cancellationToken)
    {
        try
        {
            await keycloak.SetEnabledAsync(userId, enabled, cancellationToken).ConfigureAwait(false);
        }
        catch (KeycloakUnavailableException error)
        {
            LogUndoFailed(error, userId);
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Keycloak could not complete the {Operation}; nothing was changed")]
    private partial void LogKeycloakFailed(Exception error, string operation);

    [LoggerMessage(Level = LogLevel.Error, Message = "The change was refused after Keycloak was changed, and Keycloak could not be restored for user {UserId}")]
    private partial void LogUndoFailed(Exception error, Guid userId);
}
