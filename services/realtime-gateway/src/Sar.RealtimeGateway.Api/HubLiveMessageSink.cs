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
        // Log messages go to the holders of log.view only (ICD-002 section 2.2 rule 6, FR-906); everything else to every C2 connection.
        var group = message switch
        {
            LiveMessageLogEntryAdded m => C2Hub.LogGroupOf(m.IncidentId),
            // ICD-002 section 2.2 rule 6: a subject-found alert only to the holders of alerts.subjectfound.receive (FR-809 AC 1).
            LiveMessageAlertUpserted { Data.Type: LiveMessageMapper.SubjectFoundAlertType } m => C2Hub.SubjectFoundGroupOf(m.IncidentId),
            // ICD-002 section 5.16: the hint goes to every c2.view connection, whatever incident it subscribed to.
            LiveMessageAlertsSummaryChanged => C2Hub.AllConnectionsGroup,
            _ => C2Hub.GroupOf(IncidentOf(message)),
        };
        await hub.Clients.Group(group).SendAsync(ClientMethod, json, cancellationToken).ConfigureAwait(false);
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
        LiveMessageSubjectUpdated m => m.IncidentId,
        LiveMessageReferencePointUpserted m => m.IncidentId,
        LiveMessageLogEntryAdded m => m.IncidentId,
        LiveMessageTeamUpserted m => m.IncidentId,
        LiveMessageTaskUpserted m => m.IncidentId,
        LiveMessageAlertUpserted m => m.IncidentId,
        LiveMessageBroadcastUpserted m => m.IncidentId,
        LiveMessageAlertsSummaryChanged m => m.IncidentId,
        _ => throw new ArgumentException($"Unknown live message {message.GetType().Name}.", nameof(message)),
    };
}
