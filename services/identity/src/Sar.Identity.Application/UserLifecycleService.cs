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

        var profile = early.Profile!;
        if (!profile.IsBlocked && HoldsAdministratorRole(profile) && !await profiles.AnyOtherActiveWithRolesAsync(userId, administration.AdministratorRoles, cancellationToken).ConfigureAwait(false))
        {
            // Refused before Keycloak is touched: the administrator is neither disabled nor logged out by a request that cannot succeed.
            return ChangeResult.Of(ChangeStatus.LastAdministrator);
        }

        try
        {
            // Disabled first, then the sessions: the user cannot log in again while the old sessions are being ended (FR-113 AC 1).
            // Repeated for a user who is already blocked, so a block that failed half way is repaired by trying again.
            await keycloak.SetEnabledAsync(userId, false, cancellationToken).ConfigureAwait(false);
            await keycloak.RevokeSessionsAsync(userId, cancellationToken).ConfigureAwait(false);
        }
        catch (KeycloakUnavailableException error)
        {
            LogKeycloakFailed(error, "block");
            if (!profile.IsBlocked)
            {
                await UndoAsync(userId, enabled: true, cancellationToken).ConfigureAwait(false);
            }

            return ChangeResult.Of(ChangeStatus.KeycloakUnavailable);
        }

        if (profile.IsBlocked)
        {
            return new ChangeResult(ChangeStatus.Ok, profile);
        }

        return await CommitAsync(userId, newEnabled: false, () => store.SetBlockedAsync(userId, true, expectedVersion, actor, administration.AdministratorRoles, cancellationToken), cancellationToken).ConfigureAwait(false);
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

        return await CommitAsync(userId, newEnabled: true, () => store.SetBlockedAsync(userId, false, expectedVersion, actor, administration.AdministratorRoles, cancellationToken), cancellationToken).ConfigureAwait(false);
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

        // The password is changed by now and cannot be taken back: the action is audited whatever happens to the profile in the meantime.
        return await store.RecordCredentialResetAsync(userId, actor, cancellationToken).ConfigureAwait(false);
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

    private bool HoldsAdministratorRole(UserProfile profile) => profile.RoleCodes.Any(administration.AdministratorRoles.Contains);

    /// <summary>Runs the commit; when it is refused or throws, the Keycloak change is undone (<paramref name="newEnabled"/> is the state this change gave the account).</summary>
    private async Task<ChangeResult> CommitAsync(Guid userId, bool newEnabled, Func<Task<ChangeResult>> commit, CancellationToken cancellationToken)
    {
        ChangeResult result;
        try
        {
            result = await commit().ConfigureAwait(false);
        }
        catch
        {
            await UndoAsync(userId, !newEnabled, CancellationToken.None).ConfigureAwait(false);
            throw;
        }

        if (result.Status != ChangeStatus.Ok)
        {
            await UndoAsync(userId, !newEnabled, cancellationToken).ConfigureAwait(false);
        }

        return result;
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
