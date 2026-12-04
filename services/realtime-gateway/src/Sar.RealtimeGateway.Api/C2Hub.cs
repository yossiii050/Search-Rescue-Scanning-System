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
public sealed class C2Hub(SubscriptionRegistry registry, LiveFeedPipeline pipeline, KnownIncidents incidents, IIdentityStore identities, ICapabilityEvaluator evaluator, IIncidentLookup lookup, IOptions<GatewayOptions> options, TimeProvider time) : Hub
{
    /// <summary>The SignalR group of the C2 connections of an incident (ADR-0005 rule 3).</summary>
    public static string GroupOf(Guid incidentId) => $"incident:{incidentId:D}:c2";

    /// <summary>The SignalR group of the C2 connections whose user holds <c>log.view</c> (the recipients of log messages, FR-906).</summary>
    public static string LogGroupOf(Guid incidentId) => $"incident:{incidentId:D}:c2:log";

    /// <summary>The SignalR group of the C2 connections whose user holds <c>alerts.subjectfound.receive</c> (the recipients of subject-found alerts, FR-809 AC 1).</summary>
    public static string SubjectFoundGroupOf(Guid incidentId) => $"incident:{incidentId:D}:c2:subjectfound";

    /// <summary>Every <c>c2.view</c> connection, whatever incident it subscribed to (the recipients of <c>alerts.summary-changed.v1</c>, ICD-002 section 5.16).</summary>
    public const string AllConnectionsGroup = "c2:all";

    /// <summary>Adds the connection to the incident's C2 group. Rejected without <c>c2.view</c> (FR-701).</summary>
    [RequireCapability(Capabilities.C2View)]
    public async Task<SubscribeIncidentResult> SubscribeIncident(Guid incidentId)
    {
        // FR-119 (ICD-002 section 2.2 rule 3): a C2 role sees every existing incident without assignment; an unknown incident is refused.
        if (!await incidents.WaitForAsync(incidentId, TimeSpan.FromMilliseconds(options.Value.IncidentLookupWaitMs), Context.ConnectionAborted).ConfigureAwait(false))
        {
            // OQ-035, D10: an incident older than the stream retention is not in the cache; operations is the authority. The answer is cached.
            switch (await lookup.FindAsync(incidentId, Context.ConnectionAborted).ConfigureAwait(false))
            {
                case IncidentLookupResult.Found:
                    incidents.Add(incidentId);
                    break;
                case IncidentLookupResult.Unavailable:
                    throw new HubException("incident.lookup-unavailable");
                default:
                    throw new HubException("incident.not-found");
            }
        }

        // The registry first: a disconnect during the group add then removes the entry (OnDisconnectedAsync runs after this method).
        registry.Add(Context.ConnectionId, incidentId);
        await Groups.AddToGroupAsync(Context.ConnectionId, GroupOf(incidentId)).ConfigureAwait(false);

        // ICD-002 section 2.2 rule 6: the log group only for a user who holds log.view now (the identity read model was refreshed for this call).
        if (evaluator.Evaluate(Context.User!, Capabilities.LogView, IncidentScope.None).Granted)
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, LogGroupOf(incidentId)).ConfigureAwait(false);
        }
        else
        {
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, LogGroupOf(incidentId)).ConfigureAwait(false); // a repeated subscription after the loss of log.view
        }

        // A user who gained c2.view after connecting joins the hint group now.
        await Groups.AddToGroupAsync(Context.ConnectionId, AllConnectionsGroup).ConfigureAwait(false);

        // The same for the subject-found alerts (ICD-002 section 2.2 rule 6): the loss of the capability later is handled by the identity consumer.
        if (evaluator.Evaluate(Context.User!, Capabilities.AlertsSubjectfoundReceive, IncidentScope.None).Granted)
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, SubjectFoundGroupOf(incidentId)).ConfigureAwait(false);
        }
        else
        {
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, SubjectFoundGroupOf(incidentId)).ConfigureAwait(false);
        }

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
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, LogGroupOf(incidentId)).ConfigureAwait(false);
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, SubjectFoundGroupOf(incidentId)).ConfigureAwait(false);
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

        // The alert summary hint reaches every connection of a user who may view the C2, also before it subscribed to an incident (ICD-002 section 5.16).
        if (Context.User is { } principal && Context.GetHttpContext() is { } http)
        {
            await PrincipalRefresh.RefreshAsync(principal, http.RequestServices, Context.ConnectionAborted).ConfigureAwait(false); // the roles come from the identity read model
        }

        if (Context.User is { } viewer && evaluator.Evaluate(viewer, Capabilities.C2View, IncidentScope.None).Granted)
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, AllConnectionsGroup).ConfigureAwait(false);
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

    public IReadOnlyCollection<Guid> IncidentsOf(string connectionId)
    {
        lock (_gate)
        {
            return _byConnection.TryGetValue(connectionId, out var incidents) ? [.. incidents] : [];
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
