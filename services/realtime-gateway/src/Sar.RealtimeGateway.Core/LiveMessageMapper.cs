using System.Text.Json;
using Sar.Contracts;
using Sar.Messaging;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.RealtimeGateway.Core;

/// <summary>Bus event types the gateway consumes (ICD-003 section 3, ICD-004 section 2) and the live stream each belongs to.</summary>
public static class ConsumedEvents
{
    public const string ReportsAccepted = "sar.telemetry.reports-accepted.v1";
    public const string CommStatusChanged = "sar.telemetry.comm-status-changed.v1";
    public const string SourceFlagged = "sar.telemetry.source-flagged.v1";
    public const string IncidentUpdated = "sar.operations.incident-updated.v1";
    public const string ParticipationUpserted = "sar.operations.participation-upserted.v1";

    /// <summary>Subjects of the <c>TELEMETRY</c> stream the gateway reads.</summary>
    public static IReadOnlyList<string> TelemetrySubjects { get; } =
        ["sar.telemetry.reports-accepted.*", "sar.telemetry.comm-status-changed.*", "sar.telemetry.source-flagged.*"];

    /// <summary>Subjects of the <c>OPERATIONS</c> stream the gateway reads.</summary>
    public static IReadOnlyList<string> OperationsSubjects { get; } = ["sar.operations.incident-updated.*", "sar.operations.participation-upserted.*"];

    /// <summary>The live stream of an event type, or null for an event the gateway does not forward.</summary>
    public static string? StreamOf(string type) => type switch
    {
        ReportsAccepted or CommStatusChanged or SourceFlagged => LiveStreams.Telemetry,
        IncidentUpdated or ParticipationUpserted => LiveStreams.Operations,
        _ => null,
    };
}

/// <summary>Maps producer events to live messages (ICD-002 section 5). Pure: no state, no I/O.</summary>
public static class LiveMessageMapper
{
    /// <summary>
    /// <c>participant.positions.v1</c> with the latest position (by <c>deviceTime</c>) of the reports of one event. Null when the event has no
    /// reports (the contract requires at least one).
    /// </summary>
    public static LiveMessagePositions? Positions(EventEnvelope envelope, long seq, DateTimeOffset now)
    {
        var data = Read<ReportsAcceptedData>(envelope);
        var latest = data.Reports.MaxBy(r => r.DeviceTime);
        if (latest is null)
        {
            return null;
        }

        return new LiveMessagePositions
        {
            IncidentId = envelope.IncidentId,
            Seq = seq,
            Time = now,
            Data = new PositionsData { Items = [ToPosition(data.ParticipationId, data.SourceType, latest)] },
        };
    }

    /// <summary>The position of a participation as the C2 displays it (ICD-002 section 5.1).</summary>
    public static ParticipantPosition ToPosition(Guid participationId, string sourceType, AcceptedReport report)
    {
        ArgumentNullException.ThrowIfNull(report);
        return new ParticipantPosition
        {
            ParticipationId = participationId,
            Lat = report.Lat,
            Lon = report.Lon,
            AltitudeM = report.AltitudeM,
            AltitudeReference = report.AltitudeM is null ? null : report.AltitudeReference,
            HorizontalAccuracyM = report.HorizontalAccuracyM,
            DeviceTime = report.DeviceTime,
            ReceivedAt = report.ReceivedAt,
            SpeedMps = report.SpeedMps,
            HeadingDeg = report.HeadingDeg,
            BatteryPct = report.BatteryPct,
            LowAccuracy = report.LowAccuracy,
            SourceType = sourceType,
        };
    }

    public static CommStatusChangedData CommStatus(EventEnvelope envelope) => Read<CommStatusChangedData>(envelope);

    public static SourceFlaggedData SourceFlag(EventEnvelope envelope) => Read<SourceFlaggedData>(envelope);

    public static LiveMessageCommStatus CommStatus(Guid incidentId, long seq, DateTimeOffset now, Guid participationId, string commStatus, DateTimeOffset lastDataReceivedAt, IReadOnlyList<string> flags) => new()
    {
        IncidentId = incidentId,
        Seq = seq,
        Time = now,
        Data = new CommStatusData
        {
            ParticipationId = participationId,
            CommStatus = commStatus,
            LastDataReceivedAt = lastDataReceivedAt,
            SourceFlags = flags.Count == 0 ? null : flags,
        },
    };

    public static LiveMessageIncidentUpdated IncidentUpdated(EventEnvelope envelope, long seq, DateTimeOffset now) => new()
    {
        IncidentId = envelope.IncidentId,
        Seq = seq,
        Time = now,
        Data = Read<IncidentUpdatedData>(envelope).Incident,
    };

    /// <summary>Only the list fields are broadcast: collection windows, owner and similar details stay in the producing service (NFR-702).</summary>
    public static LiveMessageParticipantUpserted ParticipantUpserted(EventEnvelope envelope, long seq, DateTimeOffset now)
    {
        var data = Read<ParticipationUpsertedData>(envelope);
        return new LiveMessageParticipantUpserted
        {
            IncidentId = envelope.IncidentId,
            Seq = seq,
            Time = now,
            Data = new ParticipantSummary
            {
                ParticipationId = data.ParticipationId,
                DisplayName = data.DisplayName,
                State = data.State,
                TrustLevel = data.TrustLevel,
                TeamId = data.TeamId,
                IsSimulated = data.IsSimulated,
                TaskId = data.TaskId,
                Version = data.Version,
            },
        };
    }

    public static LiveMessageResyncRequired Resync(Guid incidentId, string stream, string reasonCode, DateTimeOffset now) => new()
    {
        IncidentId = incidentId,
        Time = now,
        Data = new ResyncData { Stream = stream, ReasonCode = reasonCode },
    };

    private static T Read<T>(EventEnvelope envelope) =>
        envelope.Data.Deserialize<T>(ContractJson.Options) ?? throw new JsonException($"The data of event {envelope.Id} is empty.");
}
