using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Authorization.Identity;
using Sar.Contracts;
using Sar.RealtimeGateway.Core;

namespace Sar.RealtimeGateway.Api;

/// <summary>
/// <c>/hubs/c2</c> (ICD-002 section 2, ADR-0005). The client subscribes to an incident, loads the snapshots, and applies the messages the
/// gateway pushes with <c>onMessage</c>. Live delivery is a speed channel: the snapshot endpoints are the recovery path.
/// </summary>
public sealed class C2Hub(SubscriptionRegistry registry, LiveFeedPipeline pipeline, KnownIncidents incidents, IIdentityStore identities, IOptions<GatewayOptions> options, TimeProvider time) : Hub
{
    /// <summary>The SignalR group of the C2 connections of an incident (ADR-0005 rule 3).</summary>
    public static string GroupOf(Guid incidentId) => $"incident:{incidentId:D}:c2";

    /// <summary>Adds the connection to the incident's C2 group. Rejected without <c>c2.view</c> (FR-701).</summary>
    [RequireCapability(Capabilities.C2View)]
    public async Task<SubscribeIncidentResult> SubscribeIncident(Guid incidentId)
    {
        // FR-119 (ICD-002 section 2.2 rule 3): a C2 role sees every existing incident without assignment; an unknown incident is refused.
        if (!await incidents.WaitForAsync(incidentId, TimeSpan.FromMilliseconds(options.Value.IncidentLookupWaitMs), Context.ConnectionAborted).ConfigureAwait(false))
        {
            throw new HubException("incident.not-found");
        }

        // The registry first: a disconnect during the group add then removes the entry (OnDisconnectedAsync runs after this method).
        registry.Add(Context.ConnectionId, incidentId);
        await Groups.AddToGroupAsync(Context.ConnectionId, GroupOf(incidentId)).ConfigureAwait(false);
        return new SubscribeIncidentResult
        {
            Streams = new StreamSequences
            {
                Telemetry = pipeline.CurrentSeq(incidentId, LiveStreams.Telemetry),
                Operations = pipeline.CurrentSeq(incidentId, LiveStreams.Operations),
                Coverage = pipeline.CurrentSeq(incidentId, LiveStreams.Coverage), // informational, like the others (ICD-002 section 2)
            },
            ServerTime = time.GetUtcNow(),
        };
    }

    [RequireCapability(Capabilities.C2View)]
    public async Task UnsubscribeIncident(Guid incidentId)
    {
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, GroupOf(incidentId)).ConfigureAwait(false);
        registry.Remove(Context.ConnectionId, incidentId);
    }

    public override async Task OnConnectedAsync()
    {
        // A blocked user is refused at connect time too (the token of a user who was blocked is valid until it expires, ADR-0007 rule 11). The
        // claim was read when the request was authenticated; the stored state is read again now that the connection is registered, so a block that
        // arrived in between (and found no connection to close) still takes effect (FR-113 AC 1).
        var subject = Guid.TryParse(Context.User?.FindFirst("sub")?.Value, out var id) ? id : (Guid?)null;
        if (Context.User?.HasClaim(SarClaimTypes.Blocked, "true") == true
            || (subject is { } user && await identities.GetAsync(user, Context.ConnectionAborted).ConfigureAwait(false) is { IsBlocked: true }))
        {
            throw new HubException("auth.user-blocked");
        }

        await base.OnConnectedAsync().ConfigureAwait(false);
    }

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        registry.RemoveConnection(Context.ConnectionId); // SignalR removes the connection from its groups by itself
        return base.OnDisconnectedAsync(exception);
    }
}

/// <summary>The incidents with subscribed connections (the only client state the gateway keeps, in memory).</summary>
public sealed class SubscriptionRegistry : ISubscriptionRegistry
{
    private readonly Lock _gate = new();
    private readonly Dictionary<string, HashSet<Guid>> _byConnection = new(StringComparer.Ordinal);

    public void Add(string connectionId, Guid incidentId)
    {
        lock (_gate)
        {
            if (!_byConnection.TryGetValue(connectionId, out var incidents))
            {
                _byConnection[connectionId] = incidents = [];
            }

            incidents.Add(incidentId);
        }
    }

    public void Remove(string connectionId, Guid incidentId)
    {
        lock (_gate)
        {
            if (_byConnection.TryGetValue(connectionId, out var incidents) && incidents.Remove(incidentId) && incidents.Count == 0)
            {
                _byConnection.Remove(connectionId);
            }
        }
    }

    public void RemoveConnection(string connectionId)
    {
        lock (_gate)
        {
            _byConnection.Remove(connectionId);
        }
    }

    public IReadOnlyCollection<Guid> SubscribedIncidents()
    {
        lock (_gate)
        {
            return [.. _byConnection.Values.SelectMany(i => i).Distinct()];
        }
    }
}
