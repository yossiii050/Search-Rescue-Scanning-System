using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;
using Sar.Operations.Participation.Contracts;
using Sar.Operations.Tasking.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Tasking;

/// <summary>
/// Tasks (FR-401, FR-402, FR-410, FR-412; ADR-0024 rules 9, 11, 13). Every change commits the task, its stream sequence, its <c>task-upserted</c>
/// event, and its log entry in one transaction (ADR-0003 rule 2, FR-902, FR-410 AC 3).
/// </summary>
internal sealed partial class TaskService(TaskingDbContext db, IIncidentDirectory incidents, IIncidentService incidentService, IEventLog log, IParticipationTasking participation, ITeamDirectory teams, IAlerts alerts, IDownlink downlink, TimeProvider time) : ITaskService, ITaskSnapshotSource
{
    public const string EventType = "sar.operations.task-upserted.v1";
    public const string UnassignedReason = "unassigned";
    private const string AreaScan = "area-scan";

    public async Task<TaskInfo?> FindAsync(Guid taskId, CancellationToken cancellationToken)
    {
        var record = await db.Tasks.AsNoTracking().SingleOrDefaultAsync(t => t.Id == taskId, cancellationToken).ConfigureAwait(false);
        return record is null ? null : new TaskInfo(record.Id, record.IncidentId);
    }

    public async Task<IReadOnlyList<IncidentTask>> GetTasksAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var records = await db.Tasks.AsNoTracking().Where(t => t.IncidentId == incidentId).OrderBy(t => t.CreatedAt).ThenBy(t => t.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        var assignments = await db.Assignments.AsNoTracking().Where(a => a.IncidentId == incidentId).OrderBy(a => a.AssignedAt).ThenBy(a => a.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        return [.. records.Select(r => ToTask(r, assignments.Where(a => a.TaskId == r.Id)))];
    }

    public async Task<TaskResult> CreateAsync(Guid incidentId, CreateTaskRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var existing = await db.Tasks.AsNoTracking().SingleOrDefaultAsync(t => t.IncidentId == incidentId && t.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
        if (existing is not null)
        {
            return TaskResult.Ok(await ToTaskAsync(existing, cancellationToken).ConfigureAwait(false)); // a repeated request id returns the original
        }

        var incident = await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return TaskResult.Rejected(404, TaskReasonCodes.IncidentNotFound);
        }

        if (!string.Equals(incident.State, "open", StringComparison.Ordinal))
        {
            return TaskResult.Rejected(422, TaskReasonCodes.IncidentNotOpen);
        }

        if (incident.SearchEnded)
        {
            return TaskResult.Rejected(422, TaskReasonCodes.NotAcceptingTasks); // FR-211 AC 3
        }

        var name = request.Name?.Trim();
        var instructions = request.Instructions?.Trim();
        if (string.IsNullOrEmpty(name) || name.Length > 100 || instructions?.Length > 2000 || string.IsNullOrEmpty(request.Type))
        {
            return TaskResult.Rejected(400, TaskReasonCodes.SchemaInvalid);
        }

        var catalogs = incidentService.GetCatalogs();
        if (catalogs.TaskTypes?.Contains(request.Type, StringComparer.Ordinal) != true)
        {
            return TaskResult.CodeUnknown("type", request.Type);
        }

        var sweepWidth = request.SweepWidthM ?? incident.SweepWidthM; // FR-401 AC 2: the default is the incident's current setting
        if (OutOfRange(sweepWidth, catalogs))
        {
            return TaskResult.Rejected(422, TaskReasonCodes.SweepWidthOutOfRange);
        }

        var invalid = TaskGeometry.Validate(request.Geometry, requiresPolygon: string.Equals(request.Type, AreaScan, StringComparison.Ordinal), out var vertices);
        if (invalid is not null)
        {
            return TaskResult.GeometryInvalid(invalid);
        }

        var now = Truncate(time.GetUtcNow());
        var record = new TaskRecord
        {
            Id = Guid.NewGuid(),
            IncidentId = incidentId,
            RequestId = request.RequestId,
            Name = name,
            Type = request.Type,
            GeometryJson = request.Geometry?.GetRawText(),
            SweepWidthM = sweepWidth,
            Instructions = string.IsNullOrEmpty(instructions) ? null : instructions,
            State = TaskStates.Created,
            ExtendsBeyondSearchArea = TaskGeometry.ExtendsBeyond(vertices, incident.ReferenceLat, incident.ReferenceLon, incident.SearchRadiusM), // FR-401 AC 3
            QueueReason = UnassignedReason, // FR-401 AC 4, FR-409
            QueueSince = now,
            CreatedAt = now,
            CreatedBy = actor,
            ChangedBy = actor,
            ChangedAt = now,
            Version = 1,
        };
        db.Tasks.Add(record);
        try
        {
            await CommitAsync(record, now, actor, LogEntryTypes.TaskCreated,
                LogEntryDraft.DataOf(new { name = record.Name, type = record.Type, sweepWidthM = record.SweepWidthM, extendsBeyondSearchArea = record.ExtendsBeyondSearchArea }), cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            db.ChangeTracker.Clear();
            var winner = await db.Tasks.AsNoTracking().SingleAsync(t => t.IncidentId == incidentId && t.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
            return TaskResult.Ok(await ToTaskAsync(winner, cancellationToken).ConfigureAwait(false));
        }

        return TaskResult.Ok(ToTask(record, []), 201);
    }

    public async Task<TaskResult> EditAsync(Guid taskId, EditTaskRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var (record, incident, rejection) = await LoadAsync(taskId, request.ExpectedVersion, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return rejection!;
        }

        if (IsTerminal(record))
        {
            return TaskResult.Rejected(422, TaskReasonCodes.NotActive);
        }

        var name = request.Name?.Trim();
        var instructions = request.Instructions?.Trim();
        if ((request.Name is null && request.Geometry is null && request.SweepWidthM is null && request.Instructions is null)
            || (name is not null && (name.Length is 0 or > 100)) || instructions?.Length > 2000)
        {
            return TaskResult.Rejected(400, TaskReasonCodes.SchemaInvalid);
        }

        var catalogs = incidentService.GetCatalogs();
        if (request.SweepWidthM is { } width && OutOfRange(width, catalogs))
        {
            return TaskResult.Rejected(422, TaskReasonCodes.SweepWidthOutOfRange);
        }

        var changes = new List<(string Field, object? Old, object? New)>();
        var geometryChanged = false;
        if (request.Geometry is { } geometry)
        {
            var invalid = TaskGeometry.Validate(geometry, requiresPolygon: string.Equals(record.Type, AreaScan, StringComparison.Ordinal), out var vertices);
            if (invalid is not null)
            {
                return TaskResult.GeometryInvalid(invalid);
            }

            record.GeometryJson = geometry.GetRawText();
            record.ExtendsBeyondSearchArea = TaskGeometry.ExtendsBeyond(vertices, incident!.ReferenceLat, incident.ReferenceLon, incident.SearchRadiusM);
            geometryChanged = true; // recorded coverage is not changed (FR-410 AC 2)
        }

        if (name is not null && !string.Equals(name, record.Name, StringComparison.Ordinal))
        {
            changes.Add(("name", record.Name, name));
            record.Name = name;
        }

        if (request.SweepWidthM is { } newWidth && newWidth != record.SweepWidthM)
        {
            changes.Add(("sweepWidthM", record.SweepWidthM, newWidth));
            record.SweepWidthM = newWidth;
        }

        if (instructions is not null && !string.Equals(instructions, record.Instructions ?? string.Empty, StringComparison.Ordinal))
        {
            changes.Add(("instructions", record.Instructions, instructions));
            record.Instructions = instructions.Length == 0 ? null : instructions;
        }

        var now = Truncate(time.GetUtcNow());
        record.ChangedBy = actor;
        record.ChangedAt = now;
        record.Version++;
        var data = JsonSerializer.SerializeToElement(
            new
            {
                changes = changes.Select(c => new Dictionary<string, object?> { ["field"] = c.Field, ["old"] = c.Old, ["new"] = c.New }.Where(p => p.Value is not null || p.Key == "field").ToDictionary(p => p.Key, p => p.Value)),
                geometryChanged = geometryChanged ? (bool?)true : null,
            },
            ContractJson.Options);
        return await SaveAsync(record, now, actor, LogEntryTypes.TaskChanged, data, taskId, cancellationToken).ConfigureAwait(false);
    }

    public async Task<TaskResult> CloseAsync(Guid taskId, CloseTaskRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var (record, _, rejection) = await LoadAsync(taskId, request.ExpectedVersion, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return rejection!;
        }

        if (!string.Equals(record.State, TaskStates.Reported, StringComparison.Ordinal))
        {
            return TaskResult.Rejected(422, TaskReasonCodes.NotReported); // FR-412 AC 1: close only from reported
        }

        var now = Truncate(time.GetUtcNow());
        record.State = TaskStates.Closed;
        record.ClosedAt = now;
        record.QueueReason = null; // FR-409 AC 2
        record.QueueSince = null;
        record.ChangedBy = actor;
        record.ChangedAt = now;
        record.Version++;
        // FR-412 AC 2: the participations that worked on the task are told it is closed.
        var workers = new SortedSet<Guid>();
        foreach (var assignment in await db.Assignments.AsNoTracking().Where(a => a.TaskId == taskId).ToListAsync(cancellationToken).ConfigureAwait(false))
        {
            if (string.Equals(assignment.AssigneeKind, "team", StringComparison.Ordinal))
            {
                var left = (await db.Database.SqlQuery<Guid>($"SELECT participation_id AS \"Value\" FROM tasking.assignment_exclusion WHERE assignment_id = {assignment.Id}")
                    .ToListAsync(cancellationToken).ConfigureAwait(false)).ToHashSet();
                workers.UnionWith((await participation.ListTeamMembersAsync(assignment.AssigneeId, cancellationToken).ConfigureAwait(false)).Select(m => m.ParticipationId).Where(id => !left.Contains(id)));
            }
            else if (await participation.GetAsync(assignment.AssigneeId, cancellationToken).ConfigureAwait(false) is { } one && one.State is not ("checked-out" or "removed" or "rejected"))
            {
                workers.Add(one.ParticipationId);
            }
        }

        return await SaveAsync(record, now, actor, LogEntryTypes.TaskClosed, LogEntryDraft.DataOf(new { cause = "c2" }), taskId, cancellationToken, null,
            [.. workers.Select(id => new FieldNotification(record.IncidentId, id, FieldNotificationCodes.TaskClosed, TaskId: taskId))]).ConfigureAwait(false);
    }

    public async Task<TaskResult> SuspendAsync(Guid taskId, SuspendTaskRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var reason = request.Reason?.Trim();
        if (reason is { Length: 0 } or { Length: > 500 })
        {
            return TaskResult.Rejected(400, TaskReasonCodes.SchemaInvalid);
        }

        var (record, _, rejection) = await LoadAsync(taskId, request.ExpectedVersion, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return rejection!;
        }

        if (IsTerminal(record))
        {
            return TaskResult.Rejected(422, TaskReasonCodes.NotActive);
        }

        return await SuspendCoreAsync(record, reason, actor, cancellationToken).ConfigureAwait(false);
    }

    private static bool IsTerminal(TaskRecord record) => record.State is TaskStates.Closed or TaskStates.Suspended;

    private static bool OutOfRange(double width, Catalogs catalogs) =>
        !double.IsFinite(width) || catalogs.TaskSweepWidthM is { } limits && (width < limits.MinM || width > limits.MaxM);

    private async Task<(TaskRecord? Record, IncidentInfo? Incident, TaskResult? Rejection)> LoadAsync(Guid taskId, long expectedVersion, CancellationToken cancellationToken)
    {
        var record = await db.Tasks.SingleOrDefaultAsync(t => t.Id == taskId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return (null, null, TaskResult.Rejected(404, TaskReasonCodes.TaskNotFound));
        }

        if (record.Version != expectedVersion)
        {
            return (null, null, TaskResult.VersionConflict(new VersionConflictData { CurrentVersion = record.Version, ChangedAt = record.ChangedAt, ChangedBy = record.ChangedBy })); // FR-709
        }

        var incident = await incidents.FindAsync(record.IncidentId, cancellationToken).ConfigureAwait(false);
        return incident is not { State: "open" }
            ? (null, null, TaskResult.Rejected(422, TaskReasonCodes.IncidentNotOpen))
            : (record, incident, null);
    }

    private async Task<TaskResult> SaveAsync(TaskRecord record, DateTimeOffset now, string actor, string logType, JsonElement data, Guid taskId, CancellationToken cancellationToken, string? text = null, IReadOnlyList<FieldNotification>? notifications = null)
    {
        try
        {
            await CommitAsync(record, now, actor, logType, data, cancellationToken, text, notifications).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            var current = await db.Tasks.AsNoTracking().SingleAsync(t => t.Id == taskId, cancellationToken).ConfigureAwait(false);
            return TaskResult.VersionConflict(new VersionConflictData { CurrentVersion = current.Version, ChangedAt = current.ChangedAt, ChangedBy = current.ChangedBy });
        }

        return TaskResult.Ok(await ToTaskAsync(record, cancellationToken).ConfigureAwait(false));
    }

    private async Task<IncidentTask> ToTaskAsync(TaskRecord record, CancellationToken cancellationToken) =>
        ToTask(record, await db.Assignments.AsNoTracking().Where(a => a.TaskId == record.Id).OrderBy(a => a.AssignedAt).ThenBy(a => a.Id).ToListAsync(cancellationToken).ConfigureAwait(false));

    private async Task CommitAsync(TaskRecord record, DateTimeOffset now, string actor, string logType, JsonElement data, CancellationToken cancellationToken, string? text = null, IReadOnlyList<FieldNotification>? notifications = null)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        var seq = await OperationsSequence.NextAsync(db, record.IncidentId, cancellationToken).ConfigureAwait(false);
        var assignments = await db.Assignments.AsNoTracking().Where(a => a.TaskId == record.Id).OrderBy(a => a.AssignedAt).ThenBy(a => a.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        db.AddToOutbox(UpdatedEvent(record, assignments, seq, now), time);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await log.AppendAsync(db, new LogEntryDraft(record.IncidentId, actor, logType, [new LogRef { Kind = "task", Id = record.Id }], data, text), cancellationToken).ConfigureAwait(false);
        foreach (var notification in notifications ?? [])
        {
            await downlink.NotifyAsync(db, notification, now, cancellationToken).ConfigureAwait(false);
        }

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    internal static EventEnvelope UpdatedEvent(TaskRecord r, IEnumerable<AssignmentRecord> assignments, long seq, DateTimeOffset now) => new()
    {
        Id = Guid.NewGuid(),
        Type = EventType,
        Source = "operations",
        Time = now,
        IncidentId = r.IncidentId,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(ToTask(r, assignments), ContractJson.Options),
    };

    internal static IncidentTask ToTask(TaskRecord r, IEnumerable<AssignmentRecord> assignments) => new()
    {
        TaskId = r.Id,
        IncidentId = r.IncidentId,
        Name = r.Name,
        Type = r.Type,
        Geometry = r.GeometryJson is null ? null : JsonDocument.Parse(r.GeometryJson).RootElement.Clone(),
        SweepWidthM = r.SweepWidthM,
        Instructions = r.Instructions,
        State = r.State,
        ExtendsBeyondSearchArea = r.ExtendsBeyondSearchArea,
        Queue = r.QueueReason is null || r.QueueSince is null ? null : new TaskQueue { Reason = r.QueueReason, Since = r.QueueSince.Value },
        Assignments = [.. assignments.Select(ToAssignment)],
        CreatedAt = r.CreatedAt,
        CreatedBy = r.CreatedBy,
        ClosedAt = r.ClosedAt,
        SuspendedAt = r.SuspendedAt,
        SuspendReason = r.SuspendReason,
        Version = r.Version,
    };

    private static DateTimeOffset Truncate(DateTimeOffset value) =>
        new(value.UtcTicks - (value.UtcTicks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
}
