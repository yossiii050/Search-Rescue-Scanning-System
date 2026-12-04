using System.Text.Json;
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

        // The loss of alerts.subjectfound.receive stops the subject-found alerts at once, the same way.
        if (before?.Holds(authorization.Value, Capabilities.AlertsSubjectfoundReceive) == true && !state.Holds(authorization.Value, Capabilities.AlertsSubjectfoundReceive))
        {
            await revoker.LeaveSubjectFoundGroupsAsync(user).ConfigureAwait(false);
        }
    }
}

/// <summary>The incidents of the <c>OPERATIONS</c> stream, rebuilt in memory at start (FR-119: a subscription needs an existing incident).</summary>
public sealed class KnownIncidents
{
    private readonly System.Collections.Concurrent.ConcurrentDictionary<Guid, string?> _ids = new();

    public void Add(Guid incidentId, string? mode = null) => _ids.AddOrUpdate(incidentId, mode, (_, current) => mode ?? current);

    /// <summary>The mode (<c>exercise</c> or <c>real</c>) of the incident when its <c>incident-updated</c> event was read, else null.</summary>
    public string? ModeOf(Guid incidentId) => _ids.TryGetValue(incidentId, out var mode) ? mode : null;

    /// <summary>Waits up to <paramref name="wait"/> for the mode of the incident to be known (it comes from <c>incident-updated</c>, a consumer apart from the participations).</summary>
    public async Task WaitForModeAsync(Guid incidentId, TimeSpan wait, CancellationToken cancellationToken)
    {
        var deadline = DateTime.UtcNow + wait;
        while (ModeOf(incidentId) is null && DateTime.UtcNow < deadline)
        {
            await Task.Delay(TimeSpan.FromMilliseconds(50), cancellationToken).ConfigureAwait(false);
        }
    }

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
                known.Add(envelope.IncidentId, ModeOf(envelope));
                return ValueTask.CompletedTask;
            },
            stoppingToken);

    public const string DurablePrefix = "realtime-gateway-incidents-";

    private static string? ModeOf(EventEnvelope envelope) =>
        envelope.Data.ValueKind == System.Text.Json.JsonValueKind.Object
        && envelope.Data.TryGetProperty("incident", out var incident)
        && incident.ValueKind == System.Text.Json.JsonValueKind.Object
        && incident.TryGetProperty("mode", out var mode)
            ? mode.GetString()
            : null;
}

/// <summary>What the gateway knows of a participation, from <c>participation-upserted</c> (ICD-004 section 2.3).</summary>
public sealed record KnownParticipation(Guid ParticipationId, Guid IncidentId, bool IsSimulated, Guid? UserId);

/// <summary>The participations of the <c>OPERATIONS</c> stream, rebuilt in memory at start: <c>/hubs/field</c> authorizes a subscription against them (ICD-001 section 4.4).</summary>
public sealed class KnownParticipations
{
    private readonly System.Collections.Concurrent.ConcurrentDictionary<Guid, KnownParticipation> _byId = new();

    public void Add(KnownParticipation participation) => _byId[participation.ParticipationId] = participation;

    public KnownParticipation? Find(Guid participationId) => _byId.TryGetValue(participationId, out var found) ? found : null;

    /// <summary>The participation when it is known now or becomes known within <paramref name="wait"/> (the same eventual consistency as for incidents).</summary>
    public async Task<KnownParticipation?> WaitForAsync(Guid participationId, TimeSpan wait, CancellationToken cancellationToken)
    {
        var deadline = DateTime.UtcNow + wait;
        while (Find(participationId) is null)
        {
            if (DateTime.UtcNow >= deadline)
            {
                return null;
            }

            await Task.Delay(TimeSpan.FromMilliseconds(50), cancellationToken).ConfigureAwait(false);
        }

        return Find(participationId);
    }
}

/// <summary>Reads every <c>participation-upserted</c> event from the beginning, with a consumer per instance, to learn which participations exist and who owns them.</summary>
internal sealed class ParticipationCatalog(IEventBus bus, KnownParticipations known, Guid instance) : BackgroundService
{
    public const string DurablePrefix = "realtime-gateway-participations-";

    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        bus.ConsumeAsync(
            new EventConsumerOptions(StreamDefinition.Operations.Name, $"{DurablePrefix}{instance:N}", ["sar.operations.participation-upserted.*"])
            {
                InactiveThreshold = TimeSpan.FromMinutes(10),
            },
            (envelope, _) =>
            {
                if (Read(envelope) is { } participation)
                {
                    known.Add(participation);
                }

                return ValueTask.CompletedTask;
            },
            stoppingToken);

    private static KnownParticipation? Read(EventEnvelope envelope)
    {
        try
        {
            var data = envelope.Data.Deserialize<Sar.Contracts.ParticipationUpsertedData>(Sar.Contracts.ContractJson.Options);
            return data is null ? null : new KnownParticipation(data.ParticipationId, envelope.IncidentId, data.IsSimulated, data.UserId);
        }
        catch (System.Text.Json.JsonException)
        {
            return null; // not readable: nothing to learn from it
        }
    }
}
