using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Authorization.Identity;
using Sar.Contracts;
using Sar.Messaging;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.RealtimeGateway.Api;

/// <summary>Result of <c>subscribeParticipation</c> (ICD-001 section 4.4).</summary>
public sealed record SubscribeParticipationResult
{
    [JsonPropertyName("serverTime")]
    public required DateTimeOffset ServerTime { get; init; }
}

/// <summary>
/// <c>/hubs/field</c> (ICD-001 section 4.4, ADR-0025 rule 15): a speed channel for the downlink of one participation. Every message it pushes is
/// also in the downlink queue; delivery and acknowledgement go through the pull and the acknowledgement of <c>telemetry</c>.
/// </summary>
public sealed class FieldHub(KnownParticipations participations, KnownIncidents incidents, IIdentityStore identities, ICapabilityEvaluator evaluator, IOptions<GatewayOptions> options, TimeProvider time) : Hub
{
    public const string ClientMethod = "onDownlink";

    /// <summary>The SignalR group of the connections subscribed to a participation.</summary>
    public static string GroupOf(Guid participationId) => $"participation:{participationId:D}:field";

    /// <summary>
    /// Adds the connection to the participation's group. The owner may subscribe to a participation they own; the simulator client (simulation.manage,
    /// scope E) to simulated participations of Exercise incidents. Anybody else gets <c>auth.capability-missing</c>.
    /// </summary>
    public async Task<SubscribeParticipationResult> SubscribeParticipation(Guid participationId)
    {
        var participation = await participations.WaitForAsync(participationId, TimeSpan.FromMilliseconds(options.Value.IncidentLookupWaitMs), Context.ConnectionAborted).ConfigureAwait(false)
            ?? throw new HubException("participation.not-found");

        if (participation.IsSimulated)
        {
            await incidents.WaitForModeAsync(participation.IncidentId, TimeSpan.FromSeconds(2), Context.ConnectionAborted).ConfigureAwait(false); // the mode comes from another consumer
        }

        if (!MayFollow(participation))
        {
            throw new HubException("auth.capability-missing");
        }

        await Groups.AddToGroupAsync(Context.ConnectionId, GroupOf(participationId)).ConfigureAwait(false);
        return new SubscribeParticipationResult { ServerTime = time.GetUtcNow() };
    }

    public async Task UnsubscribeParticipation(Guid participationId) =>
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, GroupOf(participationId)).ConfigureAwait(false);

    public override async Task OnConnectedAsync()
    {
        // A blocked user is refused at connect time, as on /hubs/c2.
        var subject = Guid.TryParse(Context.User?.FindFirst("sub")?.Value, out var id) ? id : (Guid?)null;
        if (Context.User?.HasClaim(SarClaimTypes.Blocked, "true") == true
            || (subject is { } user && await identities.GetAsync(user, Context.ConnectionAborted).ConfigureAwait(false) is { IsBlocked: true }))
        {
            throw new HubException("auth.user-blocked");
        }

        await base.OnConnectedAsync().ConfigureAwait(false);
    }

    private bool MayFollow(KnownParticipation participation)
    {
        var principal = Context.User!;
        if (participation.IsSimulated)
        {
            // Simulated participations exist in Exercise incidents only; an incident of unknown mode is not trusted to be one.
            return incidents.ModeOf(participation.IncidentId) is { } mode
                && evaluator.Evaluate(principal, Capabilities.SimulationManage, IncidentScope.Of(mode)).Granted;
        }

        return participation.UserId is { } owner
            && Guid.TryParse(principal.FindFirst("sub")?.Value ?? principal.Identity?.Name, out var caller)
            && caller == owner
            && evaluator.Evaluate(principal, Capabilities.ScanOperate, IncidentScope.None).Granted;
    }
}

/// <summary>
/// Pushes <c>downlink-enqueued</c> messages (ICD-004 section 2.13) to the participation's group as <c>onDownlink(participationId, message)</c>. The message
/// is written as the contract type, so a pushed message is the same JSON as the pulled one (ICD-001 section 4.4). Like the live feed, the consumer starts
/// at new events: what was missed is recovered by the pull.
/// </summary>
internal sealed partial class FieldDownlinkConsumer(IEventBus bus, IHubContext<FieldHub> hub, ILogger<FieldDownlinkConsumer> logger, Guid instance) : BackgroundService
{
    public const string DurablePrefix = "realtime-gateway-field-";

    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        bus.ConsumeAsync(
            new EventConsumerOptions(StreamDefinition.Operations.Name, $"{DurablePrefix}{instance:N}", ["sar.operations.downlink-enqueued.*"])
            {
                DeliverNewOnly = true,
                InactiveThreshold = TimeSpan.FromMinutes(10),
            },
            HandleAsync,
            stoppingToken);

    private async ValueTask HandleAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        DownlinkEnqueuedData? data;
        try
        {
            data = envelope.Data.Deserialize<DownlinkEnqueuedData>(ContractJson.Options);
        }
        catch (JsonException error)
        {
            LogUnreadable(error, envelope.Id);
            return;
        }

        if (data is null)
        {
            return;
        }

        var message = JsonSerializer.SerializeToElement<DownlinkMessage>(data.Message, ContractJson.Options);
        await hub.Clients.Group(FieldHub.GroupOf(data.ParticipationId)).SendAsync(FieldHub.ClientMethod, data.ParticipationId, message, cancellationToken).ConfigureAwait(false);
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The downlink event {EventId} cannot be read and is not pushed")]
    private partial void LogUnreadable(Exception error, Guid eventId);
}
