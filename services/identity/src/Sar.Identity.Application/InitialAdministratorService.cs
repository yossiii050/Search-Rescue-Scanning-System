using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Sar.Identity.Domain;

namespace Sar.Identity.Application;

public enum InitialAdministratorOutcome
{
    /// <summary>No account is configured (<c>Sar:Identity:InitialAdministrator:Username</c> is empty).</summary>
    NotConfigured,

    /// <summary>Some profile already holds System Administrator; nothing was done.</summary>
    AlreadyExists,

    /// <summary>This call gave the configured account System Administrator.</summary>
    Seeded,
}

/// <summary>
/// Seeds the first System Administrator on a deployment that has none (FR-104, ADR-0007 rule 12, ADR-0019 rule 6): creates the configured
/// account in Keycloak with a temporary password (changed at the first login) when it does not exist, provisions its profile, and assigns the
/// role. Idempotent: a restart, or a second instance starting at the same time, never creates a second administrator.
/// </summary>
public sealed partial class InitialAdministratorService(
    IKeycloakAdmin keycloak,
    IProfileStore profiles,
    IOptions<InitialAdministratorOptions> options,
    ILogger<InitialAdministratorService> logger)
{
    public async Task<InitialAdministratorOutcome> EnsureAsync(CancellationToken cancellationToken)
    {
        var configured = options.Value;
        if (!configured.IsConfigured)
        {
            return InitialAdministratorOutcome.NotConfigured;
        }

        if (await profiles.AnyWithRoleAsync(configured.Role, cancellationToken).ConfigureAwait(false))
        {
            return InitialAdministratorOutcome.AlreadyExists;
        }

        var account = await keycloak.FindByUsernameAsync(configured.Username, cancellationToken).ConfigureAwait(false)
            ?? await keycloak.CreateUserAsync(
                new NewKeycloakUser(
                    configured.Username,
                    string.IsNullOrWhiteSpace(configured.DisplayName) ? configured.Username : configured.DisplayName,
                    configured.Phone,
                    configured.TemporaryPassword),
                cancellationToken).ConfigureAwait(false);

        var displayName = ProfileRules.IsValidDisplayName(account.DisplayName) ? account.DisplayName! : configured.DisplayName;
        var phone = ProfileRules.IsValidPhone(account.Phone) ? account.Phone! : configured.Phone;
        var seeded = await profiles.SeedAdministratorAsync(
            account.Id,
            string.IsNullOrWhiteSpace(displayName) ? configured.Username : displayName,
            phone,
            configured.Role,
            cancellationToken).ConfigureAwait(false);
        if (seeded)
        {
            LogSeeded(account.Id);
        }

        return seeded ? InitialAdministratorOutcome.Seeded : InitialAdministratorOutcome.AlreadyExists;
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Seeded the initial System Administrator {UserId}")]
    private partial void LogSeeded(Guid userId);
}
