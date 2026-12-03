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
    public const string SubjectUpserted = "sar.operations.subject-upserted.v1";
    public const string ReferencePointUpserted = "sar.operations.reference-point-upserted.v1";
    public const string LogEntryAppended = "sar.operations.log-entry-appended.v1";
    public const string TeamUpserted = "sar.operations.team-upserted.v1";
    public const string TaskUpserted = "sar.operations.task-upserted.v1";
    public const string AlertUpserted = "sar.operations.alert-upserted.v1";
    public const string BroadcastUpserted = "sar.operations.broadcast-upserted.v1";
    public const string DownlinkEnqueued = "sar.operations.downlink-enqueued.v1";
    public const string CoverageUpdated = "sar.coverage.updated.v1";
    public const string CoverageGapsUpdated = "sar.coverage.gaps-updated.v1";

    /// <summary>Subjects of the <c>TELEMETRY</c> stream the gateway reads.</summary>
    public static IReadOnlyList<string> TelemetrySubjects { get; } =
        ["sar.telemetry.reports-accepted.*", "sar.telemetry.comm-status-changed.*", "sar.telemetry.source-flagged.*"];

    /// <summary>Subjects of the <c>OPERATIONS</c> stream the gateway reads.</summary>
    public static IReadOnlyList<string> OperationsSubjects { get; } = [
        "sar.operations.incident-updated.*", "sar.operations.participation-upserted.*",
        // Sprint 5 (ICD-004 v0.4): they carry operations-stream sequence numbers, so the gateway must see them to detect real gaps only.
        // Until S5-12 forwards them as live messages they are absorbed (the sequence is tracked, nothing is sent).
        "sar.operations.subject-upserted.*", "sar.operations.reference-point-upserted.*", "sar.operations.log-entry-appended.*",
        // Sprint 6 (ICD-004 v0.5): teams and tasks.
        "sar.operations.team-upserted.*", "sar.operations.task-upserted.*",
        // Sprint 7 (ICD-004 v0.6): alerts and broadcasts. `downlink-enqueued` has no stream sequence and is read by the field push consumer.
        "sar.operations.alert-upserted.*", "sar.operations.broadcast-upserted.*",
    ];

    /// <summary>The subject of the downlink messages pushed on <c>/hubs/field</c> (ICD-004 section 2.13).</summary>
    public static IReadOnlyList<string> DownlinkSubjects { get; } = ["sar.operations.downlink-enqueued.*"];

    /// <summary>Subjects of the <c>COVERAGE</c> stream the gateway reads (ICD-003 sections 3.6 and 3.7).</summary>
    public static IReadOnlyList<string> CoverageSubjects { get; } = ["sar.coverage.updated.*", "sar.coverage.gaps-updated.*"];

    /// <summary>The live stream of an event type, or null for an event the gateway does not forward.</summary>
    public static string? StreamOf(string type) => type switch
    {
        ReportsAccepted or CommStatusChanged or SourceFlagged => LiveStreams.Telemetry,
        IncidentUpdated or ParticipationUpserted or SubjectUpserted or ReferencePointUpserted or LogEntryAppended or TeamUpserted or TaskUpserted or AlertUpserted or BroadcastUpserted => LiveStreams.Operations,
        CoverageUpdated or CoverageGapsUpdated => LiveStreams.Coverage,
        _ => null,
    };
}

/// <summary>Maps producer events to live messages (ICD-002 section 5). Pure: no state, no I/O.</summary>
public static class LiveMessageMapper
{
    /// <summary>The latest position (by <c>deviceTime</c>) of the reports of one event, or null when it has no reports (the contract requires at least one).</summary>
    public static ParticipantPosition? LatestPosition(EventEnvelope envelope)
    {
        var data = Read<ReportsAcceptedData>(envelope);
        return data.Reports.MaxBy(r => r.DeviceTime) is { } latest ? ToPosition(data.ParticipationId, data.SourceType, latest) : null;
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
                Qualifications = data.Qualifications ?? [], // v0.7: codes are broadcast (FR-308 AC 2); the note of accountedFor never reaches the event
                Appointments = data.Appointments ?? [], // v0.8: the Incident Commander badge (ADR-0025 rule 19)
                EndReason = data.EndReason,
                IsAccountedFor = data.AccountedFor is null ? null : true,
                Version = data.Version,
            },
        };
    }

    /// <summary>
    /// Sprint 5 (ICD-002 section 5.9 to 5.11): the event data is read into the contract type, so a property outside the contract (a sensitive field
    /// that should never be there, FR-1006) is dropped here and cannot pass the gateway.
    /// </summary>
    public static LiveMessageSubjectUpdated SubjectUpdated(EventEnvelope envelope, long seq, DateTimeOffset now) => new()
    {
        IncidentId = envelope.IncidentId,
        Seq = seq,
        Time = now,
        Data = Read<Sar.Contracts.Subject>(envelope),
    };

    public static LiveMessageReferencePointUpserted ReferencePointUpserted(EventEnvelope envelope, long seq, DateTimeOffset now) => new()
    {
        IncidentId = envelope.IncidentId,
        Seq = seq,
        Time = now,
        Data = Read<ReferencePoint>(envelope),
    };

    /// <summary>Sprint 6 (ICD-002 sections 5.12, 5.13): read into the contract type, so nothing outside the contract passes the gateway.</summary>
    public static LiveMessageTeamUpserted TeamUpserted(EventEnvelope envelope, long seq, DateTimeOffset now) => new()
    {
        IncidentId = envelope.IncidentId,
        Seq = seq,
        Time = now,
        Data = Read<Team>(envelope),
    };

    public static LiveMessageTaskUpserted TaskUpserted(EventEnvelope envelope, long seq, DateTimeOffset now) => new()
    {
        IncidentId = envelope.IncidentId,
        Seq = seq,
        Time = now,
        Data = Read<IncidentTask>(envelope),
    };

    /// <summary>Sprint 7 (ICD-002 sections 5.14, 5.15): read into the contract type, so nothing outside the contract passes the gateway.</summary>
    public static LiveMessageAlertUpserted AlertUpserted(EventEnvelope envelope, long seq, DateTimeOffset now) => new()
    {
        IncidentId = envelope.IncidentId,
        Seq = seq,
        Time = now,
        Data = Read<Alert>(envelope),
    };

    public static LiveMessageBroadcastUpserted BroadcastUpserted(EventEnvelope envelope, long seq, DateTimeOffset now) => new()
    {
        IncidentId = envelope.IncidentId,
        Seq = seq,
        Time = now,
        Data = Read<Broadcast>(envelope),
    };

    /// <summary>The control hint of ICD-002 section 5.16: no sequence, no alert content.</summary>
    public static LiveMessageAlertsSummaryChanged AlertsSummaryChanged(Guid incidentId, DateTimeOffset now) => new()
    {
        IncidentId = incidentId,
        Time = now,
        Data = new AlertsSummaryChangedData { IncidentId = incidentId },
    };

    /// <summary>The alert type whose recipients need <c>alerts.subjectfound.receive</c> (ICD-002 section 2.2 rule 6, FR-809 AC 1).</summary>
    public const string SubjectFoundAlertType = "subject-found";

    /// <summary>True for a message that only some <c>c2.view</c> connections receive: a log entry (<c>log.view</c>) and a subject-found alert.</summary>
    public static bool IsRecipientRestricted(AnyLiveMessage message) =>
        message is LiveMessageLogEntryAdded or LiveMessageAlertUpserted { Data.Type: SubjectFoundAlertType };

    /// <summary>True when a message may have changed the number of unacknowledged Critical alerts of its incident (ICD-002 section 5.16).</summary>
    public static bool ChangesAlertSummary(AnyLiveMessage message) => message switch
    {
        LiveMessageAlertUpserted m => string.Equals(m.Data.Level, "critical", StringComparison.Ordinal),
        LiveMessageIncidentUpdated m => string.Equals(m.Data.State, "closed", StringComparison.Ordinal),
        _ => false,
    };

    /// <summary>The log entry; its recipients are the holders of <c>log.view</c> only (ICD-002 section 2.2 rule 6, FR-906).</summary>
    public static LiveMessageLogEntryAdded LogEntryAdded(EventEnvelope envelope, long seq, DateTimeOffset now) => new()
    {
        IncidentId = envelope.IncidentId,
        Seq = seq,
        Time = now,
        Data = Read<LogEntry>(envelope),
    };

    /// <summary>Forwarded as it is: the event data and the message data are the same <c>CoverageUpdatedData</c> (ICD-002 section 5.3, ICD-003 section 3.6).</summary>
    public static LiveMessageCoverageUpdated CoverageUpdated(EventEnvelope envelope, long seq, DateTimeOffset now) => new()
    {
        IncidentId = envelope.IncidentId,
        Seq = seq,
        Time = now,
        Data = Read<CoverageUpdatedData>(envelope),
    };

    /// <summary>Forwarded as it is: the event data and the message data are the same <c>CoverageGaps</c> (ICD-002 section 5.7, ICD-003 section 3.7).</summary>
    public static LiveMessageCoverageGaps CoverageGaps(EventEnvelope envelope, long seq, DateTimeOffset now) => new()
    {
        IncidentId = envelope.IncidentId,
        Seq = seq,
        Time = now,
        Data = Read<CoverageGaps>(envelope),
    };

    public static LiveMessageResyncRequired Resync(Guid incidentId, string stream, string reasonCode, DateTimeOffset now) => new()
    {
        IncidentId = incidentId,
        Time = now,
        Data = new ResyncData { Stream = stream, ReasonCode = reasonCode },
    };

    private static T Read<T>(EventEnvelope envelope) =>
        envelope.Data.Deserialize<T>(ContractJson.Options) ?? throw new JsonException($"The data of event {envelope.Id} is empty.");
}
