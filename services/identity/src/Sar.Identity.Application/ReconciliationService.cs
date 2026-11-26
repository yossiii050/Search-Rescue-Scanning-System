using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Sar.Identity.Application;

/// <summary>
/// Provisions the Keycloak accounts that never called <c>identity</c> (ADR-0019 rule 3), so that a registered user appears in the administration
/// view within one period. A run looks at accounts created since the last complete run, with an overlap, and skips those that have a profile.
/// </summary>
public sealed partial class ReconciliationService(
    IKeycloakAdmin keycloak,
    IProfileStore profiles,
    ProvisioningService provisioning,
    IOptions<ReconciliationOptions> options,
    TimeProvider time,
    ILogger<ReconciliationService> logger)
{
    private const int BatchSize = 100;

    /// <summary>One run. Returns the number of profiles created. When Keycloak is down the exception propagates and the checkpoint stays, so the next run covers the same accounts.</summary>
    public async Task<int> RunAsync(CancellationToken cancellationToken)
    {
        var started = time.GetUtcNow();
        var reconciledUntil = await profiles.GetReconciledUntilAsync(cancellationToken).ConfigureAwait(false);
        var since = reconciledUntil - options.Value.Overlap;

        var candidates = new List<KeycloakUser>();
        await foreach (var account in keycloak.ListUsersAsync(cancellationToken).ConfigureAwait(false))
        {
            if (since is null || account.CreatedAt >= since)
            {
                candidates.Add(account);
            }
        }

        var created = 0;
        foreach (var batch in candidates.Chunk(BatchSize))
        {
            var known = await profiles.ExistingAsync([.. batch.Select(a => a.Id)], cancellationToken).ConfigureAwait(false);
            foreach (var account in batch.Where(a => !known.Contains(a.Id)))
            {
                var result = await provisioning.ProvisionAsync(account, cancellationToken).ConfigureAwait(false);
                created += result is { Created: true } ? 1 : 0;
            }
        }

        await profiles.SetReconciledUntilAsync(started, cancellationToken).ConfigureAwait(false);
        LogRun(candidates.Count, created);
        return created;
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Reconciliation looked at {Accounts} accounts and provisioned {Created}")]
    private partial void LogRun(int accounts, int created);
}
