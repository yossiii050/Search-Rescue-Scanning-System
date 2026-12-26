using System.Text.Json;
using Sar.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Telemetry.Infrastructure;

/// <summary>Builders of the <c>telemetry</c> events (ICD-003 section 3), each with its stream sequence (ICD-002 section 1).</summary>
internal static class TelemetryEvents
{
    public const string ReportsAcceptedType = "sar.telemetry.reports-accepted.v1";
    public const string CommStatusChangedType = "sar.telemetry.comm-status-changed.v1";
    public const string SourceFlaggedType = "sar.telemetry.source-flagged.v1";
    public const string PriorityEventReceivedType = "sar.telemetry.priority-event-received.v1";
    public const string DownlinkAcknowledgedType = "sar.telemetry.downlink-acknowledged.v1";

    public static EventEnvelope CommStatusChanged(Guid incident, Guid participation, string status, string previous, DateTimeOffset lastDataReceivedAt, long seq, DateTimeOffset now, PriorityPosition? lastKnownPosition = null) =>
        Envelope(
            CommStatusChangedType,
            incident,
            seq,
            now,
            new CommStatusChangedData
            {
                ParticipationId = participation,
                CommStatus = status,
                PreviousCommStatus = previous,
                LastDataReceivedAt = lastDataReceivedAt,
                LastKnownPosition = lastKnownPosition,
            });

    public static EventEnvelope SourceFlagged(Guid incident, Guid participation, string sourceId, string flag, bool active, double? skewSeconds, long seq, DateTimeOffset now) =>
        Envelope(
            SourceFlaggedType,
            incident,
            seq,
            now,
            new SourceFlaggedData
            {
                ParticipationId = participation,
                SourceId = sourceId,
                Flag = flag,
                Active = active,
                Details = skewSeconds is { } s ? JsonSerializer.SerializeToElement(new { skewSeconds = s }) : null,
            });

    public static EventEnvelope Envelope<T>(string type, Guid incident, long? seq, DateTimeOffset now, T data) => new()
    {
        Id = Guid.NewGuid(),
        Type = type,
        Source = "telemetry",
        Time = now,
        IncidentId = incident,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(data, ContractJson.Options),
    };
}
