using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Sar.Identity.Application;

/// <summary>Configuration section <c>Sar:Identity:SecurityEvents</c> (ADR-0019 rule 10).</summary>
public sealed class SecurityEventOptions
{
    public const string Section = "Sar:Identity:SecurityEvents";

    /// <summary>Runs the background job. Switched off in tests that drive the puller themselves.</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>Time between pulls. Initial value 10 seconds.</summary>
    public TimeSpan Interval { get; set; } = TimeSpan.FromSeconds(10);

    /// <summary>Events up to this long before the last complete pull are looked at again; duplicates are dropped by their key. Initial value 2 minutes.</summary>
    public TimeSpan Overlap { get; set; } = TimeSpan.FromMinutes(2);
}

/// <summary>The security event log of the realm's login events (ADR-0019 rules 9 to 12). Event types that are not part of the catalog are ignored.</summary>
public interface ISecurityEventStore
{
    /// <summary>Stores the records whose <see cref="SecurityEventRecord.ExternalId"/> is not stored yet; returns how many were new.</summary>
    Task<int> AddNewAsync(IReadOnlyList<SecurityEventRecord> records, CancellationToken cancellationToken);

    Task<DateTimeOffset?> GetPulledUntilAsync(CancellationToken cancellationToken);

    Task SetPulledUntilAsync(DateTimeOffset value, CancellationToken cancellationToken);
}

/// <summary>Maps Keycloak event types and error codes to the kinds and reason codes of the log. Display text and event details are never used (ADR-0017, NFR-602).</summary>
public static class SecurityEventMapper
{
    public static SecurityEventRecord? Map(KeycloakEvent keycloakEvent)
    {
        ArgumentNullException.ThrowIfNull(keycloakEvent);
        var (kind, reason) = keycloakEvent.Type switch
        {
            "LOGIN" or "CLIENT_LOGIN" => ("login-succeeded", (string?)null),
            "LOGIN_ERROR" or "CLIENT_LOGIN_ERROR" => ("login-failed", ReasonOf(keycloakEvent.Error)),
            "USER_DISABLED_BY_TEMPORARY_LOCKOUT" or "USER_DISABLED_BY_PERMANENT_LOCKOUT" => ("login-locked", "login.user-locked"),
            "REFRESH_TOKEN_ERROR" => ("token-refresh-failed", "token.refresh-rejected"),
            _ => (null, null),
        };
        return kind is null
            ? null
            : new SecurityEventRecord(Guid.NewGuid(), keycloakEvent.Time, kind, keycloakEvent.UserId, keycloakEvent.ClientId, keycloakEvent.IpAddress, reason, KeyOf(keycloakEvent));
    }

    /// <summary>
    /// Keycloak's error codes become catalog codes. A wrong password and an unknown user share one code, so the log does not tell the two apart
    /// (FR-102 AC 2).
    /// </summary>
    private static string? ReasonOf(string? error) => error switch
    {
        null or "" => null,
        "invalid_user_credentials" or "user_not_found" or "invalid_username_or_password" => "login.invalid-credentials",
        "user_disabled" => "login.user-disabled",
        "user_temporarily_disabled" => "login.user-locked",
        "invalid_client_credentials" or "client_not_found" => "login.invalid-client",
        _ => "login.rejected",
    };

    /// <summary>The Keycloak event id, or a stable hash of the event's identifying fields when Keycloak sends none.</summary>
    internal static string KeyOf(KeycloakEvent e)
    {
        if (!string.IsNullOrEmpty(e.Id))
        {
            return e.Id;
        }

        var text = $"{e.Time.ToUnixTimeMilliseconds()}|{e.Type}|{e.UserId}|{e.ClientId}|{e.IpAddress}|{e.Error}";
        return "h-" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)))[..32];
    }
}

/// <summary>
/// Pulls the login events of Keycloak into the security event log (ADR-0019 rule 10). A run reads the events since the last complete run (with an
/// overlap) and stores each once, by its key. When Keycloak is down the exception propagates and the checkpoint stays, so the next run
/// reads the same period: nothing is lost while the outage is shorter than the 7 days Keycloak keeps events.
/// </summary>
public sealed partial class SecurityEventPuller(
    IKeycloakAdmin keycloak,
    ISecurityEventStore store,
    IOptions<SecurityEventOptions> options,
    TimeProvider time,
    ILogger<SecurityEventPuller> logger)
{
    private const int BatchSize = 200;

    /// <summary>One run. Returns the number of new records.</summary>
    public async Task<int> RunAsync(CancellationToken cancellationToken)
    {
        var started = time.GetUtcNow();
        var pulledUntil = await store.GetPulledUntilAsync(cancellationToken).ConfigureAwait(false);
        var since = pulledUntil is null ? DateTimeOffset.UnixEpoch : pulledUntil.Value - options.Value.Overlap;

        var batch = new List<SecurityEventRecord>(BatchSize);
        var read = 0;
        var added = 0;
        await foreach (var keycloakEvent in keycloak.ListEventsAsync(since, cancellationToken).ConfigureAwait(false))
        {
            if (SecurityEventMapper.Map(keycloakEvent) is not { } record)
            {
                continue;
            }

            read++;
            batch.Add(record);
            if (batch.Count == BatchSize)
            {
                // Stored as the pages arrive, so a long outage does not hold every event in memory.
                added += await store.AddNewAsync(batch, cancellationToken).ConfigureAwait(false);
                batch.Clear();
            }
        }

        if (batch.Count > 0)
        {
            added += await store.AddNewAsync(batch, cancellationToken).ConfigureAwait(false);
        }

        await store.SetPulledUntilAsync(started, cancellationToken).ConfigureAwait(false);
        LogRun(read, added);
        return added;
    }

    [LoggerMessage(Level = LogLevel.Debug, Message = "Security event pull read {Events} events and stored {Added} new")]
    private partial void LogRun(int events, int added);
}
