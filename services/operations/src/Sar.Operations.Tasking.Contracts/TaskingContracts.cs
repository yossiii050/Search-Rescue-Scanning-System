using Sar.Contracts;

namespace Sar.Operations.Tasking.Contracts;

/// <summary>What the API needs to authorize a command on a task or assignment.</summary>
public sealed record TaskInfo(Guid TaskId, Guid IncidentId);

/// <summary>What the API needs to authorize a command on an assignment (ICD-004 section 1.17).</summary>
/// <param name="AssignmentId">Assignment id.</param>
/// <param name="TaskId">Its task.</param>
/// <param name="IncidentId">Incident of the task.</param>
/// <param name="SimulatedRespondent">The respondent (the participation, or the team's leader or members) is simulated: <c>simulation.manage</c> answers for it (ADR-0024 rule 15).</param>
public sealed record AssignmentInfo(Guid AssignmentId, Guid TaskId, Guid IncidentId, bool SimulatedRespondent, Guid? RespondentParticipationId);

/// <summary>Outcome of a task command: the task, or a rejection with status and reason code (ICD-004 sections 1.16, 1.17).</summary>
public sealed record TaskResult(
    IncidentTask? Task,
    int Status,
    string? ReasonCode,
    VersionConflictData? Conflict = null,
    TaskGeometryInvalidData? Geometry = null,
    CatalogUnknownCodeData? UnknownCode = null)
{
    public static TaskResult Ok(IncidentTask task, int status = 200) => new(task, status, null);

    public static TaskResult Rejected(int status, string reasonCode) => new(null, status, reasonCode);

    public static TaskResult VersionConflict(VersionConflictData data) => new(null, 409, TaskReasonCodes.VersionConflict, data);

    public static TaskResult GeometryInvalid(string detail) => new(null, 422, TaskReasonCodes.GeometryInvalid, Geometry: new TaskGeometryInvalidData { Detail = detail });

    public static TaskResult CodeUnknown(string field, string value) => new(null, 422, TaskReasonCodes.CatalogUnknownCode, UnknownCode: new CatalogUnknownCodeData { Field = field, Value = value });
}

/// <summary>Use cases of the Tasking module that the API exposes (FR-401, FR-402, FR-410, FR-412, ADR-0024).</summary>
public interface ITaskService
{
    Task<TaskInfo?> FindAsync(Guid taskId, CancellationToken cancellationToken);

    Task<TaskResult> CreateAsync(Guid incidentId, CreateTaskRequest request, string actor, CancellationToken cancellationToken);

    Task<TaskResult> EditAsync(Guid taskId, EditTaskRequest request, string actor, CancellationToken cancellationToken);

    Task<TaskResult> CloseAsync(Guid taskId, CloseTaskRequest request, string actor, CancellationToken cancellationToken);

    Task<TaskResult> SuspendAsync(Guid taskId, SuspendTaskRequest request, string actor, CancellationToken cancellationToken);

    Task<AssignmentInfo?> FindAssignmentAsync(Guid assignmentId, CancellationToken cancellationToken);

    /// <summary>Assigns the task to a team or a non-casual participation (FR-403); <c>waiting</c> when the assignee is busy.</summary>
    Task<TaskResult> AssignAsync(Guid taskId, AssignTaskRequest request, string actor, CancellationToken cancellationToken);

    Task<TaskResult> CancelAssignmentAsync(Guid assignmentId, CancelAssignmentRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>Accept or reject an offered assignment (FR-404).</summary>
    Task<TaskResult> RespondAsync(Guid assignmentId, RespondToAssignmentRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>Reports the outcome of an accepted assignment (FR-408).</summary>
    Task<TaskResult> ReportOutcomeAsync(Guid assignmentId, ReportOutcomeRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>Puts a member on the team's accepted task or leaves them off; the leader is always on it (FR-405, ADR-0029).</summary>
    Task<TaskResult> DistributeAsync(Guid assignmentId, Guid teamId, Guid leaderParticipationId, Guid memberParticipationId, bool onTask, long expectedVersion, string actor, CancellationToken cancellationToken);

    /// <summary>
    /// Applies the <c>taskOutcome</c> of a <c>check-out</c> priority event (FR-317, FR-408) to the accepted assignment the participation holds itself;
    /// <see langword="null"/> when it has none (a team assignment is reported by the team, not by one member leaving).
    /// </summary>
    Task<TaskResult?> ReportCheckOutOutcomeAsync(Guid participationId, string outcome, string? reason, string actor, CancellationToken cancellationToken);
}

/// <summary>Reason codes of the Tasking module (ICD-004 sections 1.16, 1.17).</summary>
public static class TaskReasonCodes
{
    public const string SchemaInvalid = "request.schema-invalid";
    public const string VersionConflict = "concurrency.version-conflict";
    public const string CatalogUnknownCode = "catalog.unknown-code";
    public const string IncidentNotFound = "incident.not-found";
    public const string IncidentNotOpen = "incident.not-open";
    public const string NotAcceptingTasks = "incident.not-accepting-tasks";
    public const string TaskNotFound = "task.not-found";
    public const string GeometryInvalid = "task.geometry-invalid";
    public const string SweepWidthOutOfRange = "task.sweep-width-out-of-range";
    public const string NotActive = "task.not-active";
    public const string NotReported = "task.not-reported";
    public const string TransitionNotAllowed = "task.transition-not-allowed";
    public const string AssigneeCasual = "assignment.assignee-casual";
    public const string AssigneeInvalid = "assignment.assignee-invalid";
    public const string AssignmentDuplicate = "assignment.duplicate";
    public const string AssignmentNotFound = "assignment.not-found";
    public const string AssignmentNotActive = "assignment.not-active";
    public const string AssignmentNotOffered = "assignment.not-offered";
    public const string AssignmentNotAccepted = "assignment.not-accepted";
    public const string OutcomeReasonRequired = "assignment.outcome-reason-required";
}

/// <summary>Task states of FR-407.</summary>
public static class TaskStates
{
    public const string Created = "created";
    public const string Assigned = "assigned";
    public const string Accepted = "accepted";
    public const string InProgress = "in-progress";
    public const string Reported = "reported";
    public const string Closed = "closed";
    public const string Suspended = "suspended";
}
