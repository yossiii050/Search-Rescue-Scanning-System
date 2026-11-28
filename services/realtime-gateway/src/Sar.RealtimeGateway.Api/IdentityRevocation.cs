using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Authorization.Identity;
using Sar.Messaging;

namespace Sar.RealtimeGateway.Api;

/// <summary>
/// Reads the <c>IDENTITY</c> stream from its beginning, with a consumer of its own per gateway instance (the gateway keeps no durable state: its
/// copy of the identity read model lives in memory and is rebuilt from the stream, ADR-0005 rule 8), applies each event to that copy, and closes
/// the user's connections with <c>session.revoked</c> when the user is blocked or no longer holds <c>c2.view</c> (ICD-002 section 2.2 rule 4).
/// </summary>
internal sealed class IdentityRevocation(
    IEventBus bus,
    IdentityEventApplier applier,
    IIdentityStore store,
    IConnectionRevoker revoker,
    IOptions<AuthorizationOptions> authorization,
    Guid instance) : BackgroundService
{
    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        bus.ConsumeAsync(
            new EventConsumerOptions(IdentityEventApplier.Stream, $"realtime-gateway-identity-{instance:N}", [IdentityEventApplier.SubjectFilter])
            {
                InactiveThreshold = TimeSpan.FromMinutes(10), // the server removes the consumer of an instance that is gone
            },
            HandleAsync,
            stoppingToken);

    private async ValueTask HandleAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        var userId = envelope.Type.StartsWith("sar.identity.user-", StringComparison.Ordinal)
            && envelope.Data.TryGetProperty("userId", out var id)
            && Guid.TryParse(id.GetString(), out var parsed)
            ? parsed
            : (Guid?)null;
        var before = userId is { } known ? await store.GetAsync(known, cancellationToken).ConfigureAwait(false) : null;
        await applier.HandleAsync(envelope, cancellationToken).ConfigureAwait(false);
        if (userId is not { } user || await store.GetAsync(user, cancellationToken).ConfigureAwait(false) is not { } state)
        {
            return;
        }

        // A block closes the connections. So does the loss of c2.view: a user who never held it (a Casual user may connect, not subscribe) keeps their
        // connection when an unrelated change, such as a qualification, arrives.
        var held = before?.Holds(authorization.Value, Capabilities.C2View) == true;
        if (state.IsBlocked || (held && !state.Holds(authorization.Value, Capabilities.C2View)))
        {
            await revoker.RevokeAsync(user).ConfigureAwait(false);
            return;
        }

        // The loss of log.view stops the log messages at once; the connection itself stays (ICD-002 section 2.2 rule 6, FR-906).
        if (before?.Holds(authorization.Value, Capabilities.LogView) == true && !state.Holds(authorization.Value, Capabilities.LogView))
        {
            await revoker.LeaveLogGroupsAsync(user).ConfigureAwait(false);
        }
    }
}

/// <summary>The incidents of the <c>OPERATIONS</c> stream, rebuilt in memory at start (FR-119: a subscription needs an existing incident).</summary>
public sealed class KnownIncidents
{
    private readonly System.Collections.Concurrent.ConcurrentDictionary<Guid, byte> _ids = new();

    public void Add(Guid incidentId) => _ids[incidentId] = 0;

    public bool Contains(Guid incidentId) => _ids.ContainsKey(incidentId);

    /// <summary>
    /// True when the incident is known now or becomes known within <paramref name="wait"/>. An incident that was just opened reaches the gateway
    /// through the bus a moment after the C2 receives the answer of <c>operations</c>, and a restarted gateway is still replaying the stream:
    /// a short wait keeps both from being reported as <c>incident.not-found</c> (OQ-035).
    /// </summary>
    public async Task<bool> WaitForAsync(Guid incidentId, TimeSpan wait, CancellationToken cancellationToken)
    {
        var deadline = DateTime.UtcNow + wait;
        while (!Contains(incidentId))
        {
            if (DateTime.UtcNow >= deadline)
            {
                return false;
            }

            await Task.Delay(TimeSpan.FromMilliseconds(50), cancellationToken).ConfigureAwait(false);
        }

        return true;
    }
}

/// <summary>Reads every <c>incident-updated</c> event of the stream from its beginning, with a consumer per instance, to learn which incidents exist.</summary>
internal sealed class IncidentCatalog(IEventBus bus, KnownIncidents known, Guid instance) : BackgroundService
{
    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        bus.ConsumeAsync(
            new EventConsumerOptions(StreamDefinition.Operations.Name, $"{DurablePrefix}{instance:N}", ["sar.operations.incident-updated.*"])
            {
                InactiveThreshold = TimeSpan.FromMinutes(10),
            },
            (envelope, _) =>
            {
                known.Add(envelope.IncidentId);
                return ValueTask.CompletedTask;
            },
            stoppingToken);

    public const string DurablePrefix = "realtime-gateway-incidents-";
}
