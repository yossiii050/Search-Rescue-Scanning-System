using System.Text.Json;
using Microsoft.AspNetCore.SignalR;
using Sar.Contracts;
using Sar.RealtimeGateway.Core;

namespace Sar.RealtimeGateway.Api;

/// <summary>Pushes live messages to the C2 group of the incident as <c>onMessage(LiveMessage)</c>.</summary>
internal sealed class HubLiveMessageSink(IHubContext<C2Hub> hub) : ILiveMessageSink
{
    public const string ClientMethod = "onMessage";

    public async ValueTask SendAsync(AnyLiveMessage message, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(message);
        // Serialized as the contract base type so that the `type` discriminator is written; every connection gets the same bytes (FR-708).
        var json = JsonSerializer.SerializeToElement(message, ContractJson.Options);
        await hub.Clients.Group(C2Hub.GroupOf(IncidentOf(message))).SendAsync(ClientMethod, json, cancellationToken).ConfigureAwait(false);
    }

    private static Guid IncidentOf(AnyLiveMessage message) => message switch
    {
        LiveMessagePositions m => m.IncidentId,
        LiveMessageCommStatus m => m.IncidentId,
        LiveMessageIncidentUpdated m => m.IncidentId,
        LiveMessageParticipantUpserted m => m.IncidentId,
        LiveMessageCoverageUpdated m => m.IncidentId,
        LiveMessageCoverageGaps m => m.IncidentId,
        LiveMessageResyncRequired m => m.IncidentId,
        _ => throw new ArgumentException($"Unknown live message {message.GetType().Name}.", nameof(message)),
    };
}
