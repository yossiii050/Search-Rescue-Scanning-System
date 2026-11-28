using Sar.Contracts;

namespace Sar.Operations.Tasking.Contracts;

/// <summary>What the API needs to authorize a command on a task or assignment.</summary>
public sealed record TaskInfo(Guid TaskId, Guid IncidentId);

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
