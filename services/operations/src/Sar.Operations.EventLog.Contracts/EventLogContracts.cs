using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Sar.Contracts;

namespace Sar.Operations.EventLog.Contracts;

/// <summary>
/// What a module records (ADR-0021 rule 3). <c>Data</c> holds codes and values only, never display text and never a sensitive value;
/// <c>Changes</c> is the usual shape for edits.
/// </summary>
/// <param name="IncidentId">The incident the entry belongs to.</param>
/// <param name="Actor">Actor identifier (ICD-005 section 1.8).</param>
/// <param name="Type">Open catalog code (ICD-004 section 6).</param>
/// <param name="Refs">Related entities, may be empty.</param>
/// <param name="Data">Type-specific object.</param>
/// <param name="Text">Manual entries and corrections.</param>
/// <param name="Location">Manual entries.</param>
/// <param name="CorrectsEntryId">Corrections.</param>
public sealed record LogEntryDraft(
    Guid IncidentId,
    string Actor,
    string Type,
    IReadOnlyList<LogRef> Refs,
    JsonElement Data,
    string? Text = null,
    LatLon? Location = null,
    Guid? CorrectsEntryId = null)
{
    /// <summary>Builds <c>data</c> as <c>{ changes: [{ field, old?, new? }] }</c> from field names with their old and new values (null means absent).</summary>
    public static JsonElement ChangesData(params (string Field, object? Old, object? New)[] changes) =>
        JsonSerializer.SerializeToElement(
            new { changes = changes.Select(c => new Dictionary<string, object?> { ["field"] = c.Field, ["old"] = c.Old, ["new"] = c.New }.Where(p => p.Value is not null || p.Key == "field").ToDictionary(p => p.Key, p => p.Value)) },
            ContractJson.Options);

    /// <summary>Builds <c>data</c> from an anonymous object or record of codes and values.</summary>
    public static JsonElement DataOf(object data) => JsonSerializer.SerializeToElement(data, ContractJson.Options);

    public static JsonElement EmptyData { get; } = JsonSerializer.SerializeToElement(new { }, ContractJson.Options);
}

/// <summary>The public interface other modules use to record (ADR-0021 rule 1). It is the only way to write the log.</summary>
public interface IEventLog
{
    /// <summary>
    /// Appends an entry inside the transaction of <paramref name="unitOfWork"/> (ADR-0021 rule 2): <c>logSeq</c>, the stream sequence, and the
    /// <c>log-entry-appended</c> outbox row are written with the caller's change and commit or roll back with it. The caller has an open
    /// transaction on <c>unitOfWork</c>; the entry is persisted when the caller commits.
    /// </summary>
    Task<LogEntry> AppendAsync(DbContext unitOfWork, LogEntryDraft draft, CancellationToken cancellationToken);
}

/// <summary>Filters of <c>GET /v1/incidents/{incidentId}/log</c> (ICD-004 section 1.12); they combine with AND, several <c>Types</c> with OR.</summary>
public sealed record LogQuery(IReadOnlyList<string> Types, string? Actor, DateTimeOffset? From, DateTimeOffset? To, long? BeforeSeq, int Limit);

/// <summary>Outcome of a log use case: the page or entry, or a rejection.</summary>
public sealed record LogResult<T>(T? Value, int Status, string? ReasonCode) where T : class;

/// <summary>Factories of <see cref="LogResult{T}"/>.</summary>
public static class LogResult
{
    public static LogResult<T> Ok<T>(T value, int status = 200) where T : class => new(value, status, null);

    public static LogResult<T> Rejected<T>(int status, string reasonCode) where T : class => new(null, status, reasonCode);
}

/// <summary>Use cases of the Event Log module that the API exposes (ICD-004 section 1.12). Nothing edits or deletes an entry (FR-904 AC 1).</summary>
public interface IEventLogService
{
    Task<LogResult<LogPage>> GetPageAsync(Guid incidentId, LogQuery query, CancellationToken cancellationToken);

    /// <summary>Manual entry (FR-903); a repeated <c>RequestId</c> returns the original entry.</summary>
    Task<LogResult<LogEntry>> AddManualAsync(Guid incidentId, CreateLogEntryRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>Correction (FR-904 AC 2); the original stays.</summary>
    Task<LogResult<LogEntry>> CorrectAsync(Guid incidentId, Guid entryId, CorrectLogEntryRequest request, string actor, CancellationToken cancellationToken);
}

/// <summary>Reason codes of the Event Log module (ICD-004 sections 1.12, 1.13).</summary>
public static class EventLogReasonCodes
{
    public const string SchemaInvalid = "request.schema-invalid";
    public const string IncidentNotFound = "incident.not-found";
    public const string IncidentNotOpen = "incident.not-open";
    public const string EntryNotFound = "log-entry.not-found";
}

/// <summary>Entry types of the log catalog (ICD-004 section 6). The catalog is open: later sprints add types.</summary>
public static class LogEntryTypes
{
    public const string IncidentOpened = "incident-opened";
    public const string IncidentDetailsChanged = "incident-details-changed";
    public const string SearchAreaChanged = "search-area-changed";
    public const string CoverageSettingsChanged = "coverage-settings-changed";
    public const string SearchEnded = "search-ended";
    public const string IncidentDisconnected = "incident-disconnected";
    public const string IncidentClosed = "incident-closed";
    public const string IncidentCloseOverridden = "incident-close-overridden";
    public const string ReferencePointAdded = "reference-point-added";
    public const string ReferencePointChanged = "reference-point-changed";
    public const string ReferencePointMoved = "reference-point-moved";
    public const string SubjectAdded = "subject-added";
    public const string SubjectChanged = "subject-changed";
    public const string SubjectPhotoChanged = "subject-photo-changed";
    public const string SubjectPhotoRemoved = "subject-photo-removed";
    public const string SubjectSensitiveFieldsChanged = "subject-sensitive-fields-changed";
    public const string SubjectResolved = "subject-resolved";
    public const string ParticipationCreated = "participation-created";
    public const string ParticipationStateChanged = "participation-state-changed";
    public const string ParticipationApproved = "participation-approved";
    public const string ParticipationRejected = "participation-rejected";
    public const string ParticipationReleased = "participation-released";
    public const string ParticipationRemoved = "participation-removed";
    public const string ParticipationAccountedFor = "participation-accounted-for";
    public const string ParticipationTeamChanged = "participation-team-changed";
    public const string TeamCreated = "team-created";
    public const string TeamChanged = "team-changed";
    public const string TeamLeaderAppointed = "team-leader-appointed";
    public const string TeamLeaderMissing = "team-leader-missing";
    public const string TeamInvitationSent = "team-invitation-sent";
    public const string TeamInvitationAnswered = "team-invitation-answered";
    public const string TaskCreated = "task-created";
    public const string TaskChanged = "task-changed";
    public const string TaskAssigned = "task-assigned";
    public const string AssignmentCancelled = "assignment-cancelled";
    public const string AssignmentAnswered = "assignment-answered";
    public const string AssignmentOutcomeReported = "assignment-outcome-reported";
    public const string AssignmentAssigneeLeft = "assignment-assignee-left";
    public const string AssignmentDistributed = "assignment-distributed";
    public const string TaskClosed = "task-closed";
    public const string TaskSuspended = "task-suspended";
    public const string AlertRaised = "alert-raised";
    public const string AlertAcknowledged = "alert-acknowledged";
    public const string AlertResolved = "alert-resolved";
    public const string AlertTextAdded = "alert-text-added";
    public const string BroadcastSent = "broadcast-sent";
    public const string PriorityEventReceived = "priority-event-received";
    public const string ManualEntry = "manual-entry";
    public const string Correction = "correction";

    /// <summary>Every type of the catalog (Sprint 5 and Sprint 6), as <c>GET /v1/catalogs</c> lists it.</summary>
    public static IReadOnlyList<string> All { get; } =
    [
        IncidentOpened, IncidentDetailsChanged, SearchAreaChanged, CoverageSettingsChanged, SearchEnded, IncidentDisconnected, IncidentClosed, IncidentCloseOverridden,
        ReferencePointAdded, ReferencePointChanged, ReferencePointMoved, SubjectAdded, SubjectChanged, SubjectPhotoChanged, SubjectPhotoRemoved,
        SubjectSensitiveFieldsChanged, SubjectResolved, ParticipationCreated, ParticipationStateChanged, ManualEntry, Correction,
        ParticipationApproved, ParticipationRejected, ParticipationReleased, ParticipationRemoved, ParticipationAccountedFor, ParticipationTeamChanged,
        TeamCreated, TeamChanged, TeamLeaderAppointed, TeamLeaderMissing, TeamInvitationSent, TeamInvitationAnswered,
        TaskCreated, TaskChanged, TaskAssigned, AssignmentCancelled, AssignmentAnswered, AssignmentOutcomeReported, AssignmentAssigneeLeft, AssignmentDistributed, TaskClosed, TaskSuspended,
        AlertRaised, AlertAcknowledged, AlertResolved, AlertTextAdded, BroadcastSent, PriorityEventReceived,
    ];
}
