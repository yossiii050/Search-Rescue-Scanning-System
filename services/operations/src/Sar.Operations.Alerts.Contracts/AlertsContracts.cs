using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Sar.Contracts;

namespace Sar.Operations.Alerts.Contracts;

/// <summary>Alert levels (FR-801). Every type has exactly one.</summary>
public static class AlertLevels
{
    public const string Critical = "critical";
    public const string Warning = "warning";
    public const string Info = "info";
}

/// <summary>Alert states (ICD-004 section 1.18).</summary>
public static class AlertStates
{
    public const string Open = "open";
    public const string Resolved = "resolved";
}

/// <summary>Resolution causes (ICD-004 section 1.18).</summary>
public static class AlertCauses
{
    public const string Resolved = "resolved";
    public const string Verified = "verified";
    public const string Rejected = "rejected";
    public const string FalseAlarm = "false-alarm";
    public const string Handled = "handled";
    public const string AutoCleared = "auto-cleared";
    public const string IncidentClosed = "incident-closed";
    public const string Info = "info";
}

/// <summary>Who receives a Team Leader copy of an alert (ADR-0025 rule 13).</summary>
public static class TeamLeaderDelivery
{
    public const string None = "none";
    public const string OwnTeamMember = "own-team-member";
    public const string SenderTeam = "sender-team";
}

/// <summary>The MVP alert types (ICD-004 section 1.18, FR-805). The catalog is open: a configured type needs no code change.</summary>
public static class AlertTypes
{
    public const string Sos = "sos";
    public const string SubjectFound = "subject-found";
    public const string CriticalFinding = "critical-finding";
    public const string LostContact = "lost-contact";
    public const string BatteryCritical = "battery-critical";
    public const string ProbablyBatteryDepleted = "probably-battery-depleted";
    public const string TeamWithoutLeader = "team-without-leader";
    public const string LowBatteryAtJoin = "low-battery-at-join";
    public const string TlQualificationRevoked = "tl-qualification-revoked";
    public const string ParticipantJoined = "participant-joined";
    public const string JoinRequestPending = "join-request-pending";
    public const string AssignmentAccepted = "assignment-accepted";
    public const string AssignmentRejected = "assignment-rejected";
    public const string TaskOutcomeReported = "task-outcome-reported";
    public const string TeamInvitationDeclined = "team-invitation-declined";
    public const string ParticipantCheckedOut = "participant-checked-out";
}

/// <summary>One catalog entry: the level of a type, who gets a Team Leader copy, and whether it clears by itself (ADR-0025 rule 2).</summary>
public sealed record AlertCatalogEntry(string Type, string Level, string TeamLeaderDelivery, bool AutoClear);

/// <summary>The alert catalog: deployment configuration with the MVP entries as defaults (FR-805 AC 3).</summary>
public interface IAlertCatalog
{
    IReadOnlyList<AlertCatalogEntry> Entries { get; }

    AlertCatalogEntry? Find(string type);
}

/// <summary>What a module asks <see cref="IAlerts"/> to raise (ADR-0025 rule 1). <paramref name="ReportText"/> is the Sensitive report text of a <c>subject-found</c> alert: it is stored apart and never enters <c>Alert</c>.</summary>
public sealed record RaiseAlert(
    Guid IncidentId,
    string Type,
    string Actor,
    DateTimeOffset Now,
    Guid? ParticipationId = null,
    Guid? TeamId = null,
    Guid? TaskId = null,
    AlertPosition? Position = null,
    Guid? SourceEventId = null,
    string? Text = null,
    string? ReportText = null,
    JsonElement? Data = null);

/// <summary>Result of raising: the alert, and whether a new one was created (false: the open cause already existed, ADR-0025 rule 9).</summary>
public sealed record RaiseAlertResult(Alert Alert, bool Created);

/// <summary>Selects open alerts to resolve; every given member must match.</summary>
public sealed record AlertSelector(Guid IncidentId, string? Type = null, Guid? ParticipationId = null, Guid? TeamId = null, Guid? SourceEventId = null);

/// <summary>
/// The public interface other modules use to raise and clear alerts, inside their own transaction (ADR-0025 rule 1, ADR-0002 rule 3).
/// <paramref name="unitOfWork"/> has an open transaction: the alert row, its stream sequence, its <c>alert-upserted</c> event, and its log entry commit with the caller's change.
/// </summary>
public interface IAlerts
{
    /// <summary>
    /// Raises an alert of a catalog type. Critical alerts are idempotent by <c>SourceEventId</c>, Warnings are unique per open <c>(type, participation)</c>
    /// or <c>(type, team)</c> (ADR-0025 rule 9); Info alerts are stored already resolved with cause <c>info</c>.
    /// </summary>
    Task<RaiseAlertResult> RaiseAsync(DbContext unitOfWork, RaiseAlert request, CancellationToken cancellationToken);

    /// <summary>Resolves every open alert that matches, with <paramref name="cause"/>; returns the alerts that were resolved.</summary>
    Task<IReadOnlyList<Alert>> ResolveAsync(DbContext unitOfWork, AlertSelector selector, string cause, string? actor, string? note, DateTimeOffset now, CancellationToken cancellationToken);
}

/// <summary>The caller's view of alerts: <c>subject-found</c> alerts exist only for holders of <c>alerts.subjectfound.receive</c> (FR-809 AC 1).</summary>
public sealed record AlertViewer(bool MaySeeSubjectFound);

/// <summary>What the API needs to authorize a command on an alert.</summary>
public sealed record AlertInfo(Guid AlertId, Guid IncidentId, string Type);

/// <summary>Outcome of an alert use case: the value, or a rejection with status and reason code (ICD-004 section 1.18).</summary>
public sealed record AlertResult<T>(T? Value, int Status, string? ReasonCode, VersionConflictData? Conflict = null) where T : class;

/// <summary>Factories of <see cref="AlertResult{T}"/>.</summary>
public static class AlertResult
{
    public static AlertResult<T> Ok<T>(T value) where T : class => new(value, 200, null);

    public static AlertResult<T> Rejected<T>(int status, string reasonCode) where T : class => new(null, status, reasonCode);

    public static AlertResult<T> VersionConflict<T>(VersionConflictData data) where T : class => new(null, 409, AlertReasonCodes.VersionConflict, data);
}

/// <summary>Use cases of the Alerts module that the API exposes (ICD-004 section 1.18).</summary>
public interface IAlertService
{
    /// <summary>The alert and its incident; <see langword="null"/> when unknown or when it is a <c>subject-found</c> alert the viewer may not see.</summary>
    Task<AlertInfo?> FindAsync(Guid alertId, AlertViewer viewer, CancellationToken cancellationToken);

    Task<AlertResult<Alert>> AcknowledgeAsync(Guid alertId, AcknowledgeAlertRequest request, string actor, CancellationToken cancellationToken);

    Task<AlertResult<Alert>> HandleAsync(Guid alertId, HandleAlertRequest request, string actor, CancellationToken cancellationToken);

    Task<AlertResult<Alert>> ResolveSosAsync(Guid alertId, ResolveSosRequest request, string actor, CancellationToken cancellationToken);

    Task<AlertResult<Alert>> VerifyAsync(Guid alertId, VerifySubjectFoundRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>Sensitive report text of a <c>subject-found</c> alert; the read is recorded (ADR-0022).</summary>
    Task<AlertResult<AlertReportText>> GetReportTextAsync(Guid alertId, string reader, CancellationToken cancellationToken);

    Task<AlertList> ListAsync(Guid incidentId, bool includeResolved, int limit, DateTimeOffset? beforeRaisedAt, AlertViewer viewer, CancellationToken cancellationToken);

    /// <summary>Unacknowledged open Critical alerts per incident, for the incidents in <paramref name="incidentIds"/>.</summary>
    Task<IReadOnlyDictionary<Guid, long>> CountUnacknowledgedCriticalAsync(IReadOnlyCollection<Guid> incidentIds, AlertViewer viewer, CancellationToken cancellationToken);

    /// <summary>Incidents that have at least one open, unacknowledged Critical alert the viewer may see.</summary>
    Task<IReadOnlyList<Guid>> IncidentsWithUnacknowledgedCriticalAsync(AlertViewer viewer, CancellationToken cancellationToken);
}

/// <summary>Alerts for the snapshot: every open alert plus those resolved in the last 10 minutes, Info included (ICD-002 section 4, ADR-0025 rule 17).</summary>
public interface IAlertSnapshotSource
{
    Task<IReadOnlyList<Alert>> GetAlertsAsync(Guid incidentId, AlertViewer viewer, CancellationToken cancellationToken);
}

/// <summary>Reason codes of the Alerts module (ICD-004 section 1.18).</summary>
public static class AlertReasonCodes
{
    public const string SchemaInvalid = "request.schema-invalid";
    public const string VersionConflict = "concurrency.version-conflict";
    public const string NotFound = "alert.not-found";
    public const string NotCritical = "alert.not-critical";
    public const string AlreadyAcknowledged = "alert.already-acknowledged";
    public const string NotOpen = "alert.not-open";
    public const string NotHandleable = "alert.not-handleable";
    public const string NotSos = "alert.not-sos";
    public const string NotSubjectFound = "alert.not-subject-found";
    public const string ReasonRequired = "alert.reason-required";
    public const string IncidentNotOpen = "incident.not-open";
}
