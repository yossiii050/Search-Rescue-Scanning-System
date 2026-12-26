using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Kernel;
using Sar.Operations.Participation.Contracts;
using Sar.Operations.Tasking.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Tasking;

/// <summary>
/// The assignment rules of ADR-0024 rules 10 to 16 on one <see cref="TaskingDbContext"/> inside an open transaction: task state and queue derivation,
/// the promotion of waiting assignments, the <c>taskId</c> of working participations, the assignee-left rule, and the end-search rule. The API commands, the
/// participation observer, and the end-search hook all use it, so every path derives the same way.
/// </summary>
internal sealed class AssignmentEngine(TaskingDbContext db, IParticipationTasking participation, IEventLog log, IAlerts alerts, IDownlink downlink, ITeamDirectory teams, TimeProvider time)
{
    public const string OutcomeCompleted = "completed";
    public const string OutcomePartial = "partially-completed";
    public const string OutcomeNot = "not-completed";

    private readonly HashSet<TaskRecord> _changed = [];
    private readonly List<LogEntryDraft> _logs = [];
    private readonly List<RaiseAlert> _alerts = [];
    private readonly List<FieldNotification> _notifications = [];
    private readonly Dictionary<Guid, HashSet<Guid>> _workers = [];

    /// <summary>Tasks whose state, queue, or assignments changed in this unit of work; each gets one version increment and one event.</summary>
    public IReadOnlyCollection<TaskRecord> Changed => _changed;

    public IReadOnlyList<LogEntryDraft> Logs => _logs;

    public void Touch(TaskRecord task) => _changed.Add(task);

    public void AddLog(LogEntryDraft draft) => _logs.Add(draft);

    /// <summary>Queues an Info alert (ADR-0025 rule 3), raised in the transaction that saves the change.</summary>
    public void AddAlert(RaiseAlert alert) => _alerts.Add(alert);

    /// <summary>The participation that answers an offered assignment: the assignee, or the Team Leader of a team assignee (ADR-0024 rule 9).</summary>
    public async Task QueueOfferedAsync(AssignmentRecord assignment, TaskRecord task, CancellationToken cancellationToken)
    {
        Guid? recipient = string.Equals(assignment.AssigneeKind, "team", StringComparison.Ordinal)
            ? (await teams.GetAsync(assignment.AssigneeId, cancellationToken).ConfigureAwait(false))?.LeaderParticipationId
            : assignment.AssigneeId;
        if (recipient is { } id)
        {
            _notifications.Add(new FieldNotification(task.IncidentId, id, FieldNotificationCodes.AssignmentOffered, TaskId: task.Id, AssignmentId: assignment.Id)); // ICD-004 section 1.20
        }
    }

    /// <summary>Tells the participations that worked on the task when it was closed or suspended (FR-412 AC 2); they were collected when their assignments ended.</summary>
    public void QueueTaskState(TaskRecord task, string code)
    {
        if (!_workers.TryGetValue(task.Id, out var workers))
        {
            return;
        }

        foreach (var id in workers.Order())
        {
            _notifications.Add(new FieldNotification(task.IncidentId, id, code, TaskId: task.Id));
        }
    }

    public Task<List<AssignmentRecord>> AssignmentsOfAsync(Guid taskId, CancellationToken cancellationToken) =>
        db.Assignments.Where(a => a.TaskId == taskId).OrderBy(a => a.AssignedAt).ThenBy(a => a.Id).ToListAsync(cancellationToken);

    /// <summary>
    /// The participations that work on an assignment: the participation itself, or every non-terminal member of the team that the Team Leader did not
    /// leave off (ADR-0024 rule 12, ADR-0029).
    /// </summary>
    public async Task<IReadOnlyList<Guid>> WorkingAsync(AssignmentRecord assignment, IReadOnlySet<Guid>? excluding, CancellationToken cancellationToken)
    {
        IReadOnlyList<Guid> ids;
        if (assignment.AssigneeKind == "team")
        {
            var left = await ExcludedAsync(assignment.Id, cancellationToken).ConfigureAwait(false);
            ids = [.. (await participation.ListTeamMembersAsync(assignment.AssigneeId, cancellationToken).ConfigureAwait(false)).Select(m => m.ParticipationId).Where(id => !left.Contains(id))];
        }
        else
        {
            var one = await participation.GetAsync(assignment.AssigneeId, cancellationToken).ConfigureAwait(false);
            ids = one is null || IsTerminal(one.State) ? [] : [one.ParticipationId];
        }

        return excluding is null ? ids : [.. ids.Where(id => !excluding.Contains(id))];
    }

    public async Task<HashSet<Guid>> ExcludedAsync(Guid assignmentId, CancellationToken cancellationToken) =>
        [.. await db.Database.SqlQuery<Guid>($"SELECT participation_id AS \"Value\" FROM tasking.assignment_exclusion WHERE assignment_id = {assignmentId}")
            .ToListAsync(cancellationToken).ConfigureAwait(false)];

    /// <summary>Replaces the members a Team Leader left off, and moves <c>taskId</c> and the notifications with the difference (FR-405, ADR-0029).</summary>
    public async Task<bool> DistributeAsync(AssignmentRecord assignment, TaskRecord task, IReadOnlyList<Guid> members, IReadOnlySet<Guid> excluded, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var before = await ExcludedAsync(assignment.Id, cancellationToken).ConfigureAwait(false);
        var added = members.Where(id => before.Contains(id) && !excluded.Contains(id)).ToList();
        var removed = members.Where(id => !before.Contains(id) && excluded.Contains(id)).ToList();
        if (added.Count == 0 && removed.Count == 0)
        {
            return false;
        }

        await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM tasking.assignment_exclusion WHERE assignment_id = {assignment.Id}", cancellationToken).ConfigureAwait(false);
        foreach (var id in excluded)
        {
            await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO tasking.assignment_exclusion (assignment_id, participation_id) VALUES ({assignment.Id}, {id})", cancellationToken).ConfigureAwait(false);
        }

        await participation.SetTaskAsync(db, removed, null, actor, now, cancellationToken).ConfigureAwait(false);
        await participation.SetTaskAsync(db, added, task.Id, actor, now, cancellationToken).ConfigureAwait(false);
        foreach (var id in added)
        {
            _notifications.Add(new FieldNotification(task.IncidentId, id, FieldNotificationCodes.TaskPartAssigned, TaskId: task.Id, AssignmentId: assignment.Id));
            if ((await participation.GetAsync(id, cancellationToken).ConfigureAwait(false))?.State == "scanning")
            {
                task.InProgress = true; // FR-407 AC 1
            }
        }

        foreach (var id in removed)
        {
            _notifications.Add(new FieldNotification(task.IncidentId, id, FieldNotificationCodes.TaskPartRemoved, TaskId: task.Id, AssignmentId: assignment.Id));
        }

        Derive(task, await AssignmentsOfAsync(task.Id, cancellationToken).ConfigureAwait(false), now);
        _changed.Add(task);
        return true;
    }

    private static bool IsTerminal(string state) => state is "checked-out" or "removed" or "rejected";

    /// <summary>Derives the task state and queue from its assignments (ADR-0024 rules 11 and 13). Closed and suspended tasks are never derived.</summary>
    public void Derive(TaskRecord task, IReadOnlyList<AssignmentRecord> assignments, DateTimeOffset now)
    {
        if (task.State is TaskStates.Closed or TaskStates.Suspended)
        {
            return;
        }

        var accepted = assignments.Any(a => a.State == AssignmentStates.Accepted);
        var pending = assignments.Any(a => a.State is AssignmentStates.Waiting or AssignmentStates.Offered);
        var reported = assignments.Any(a => a.State == AssignmentStates.Reported);
        if (!accepted)
        {
            task.InProgress = false; // sticky only while an assignment stays accepted
        }

        var state = reported && !pending && !accepted
            ? TaskStates.Reported // FR-407 AC 2
            : accepted ? (task.InProgress ? TaskStates.InProgress : TaskStates.Accepted)
            : pending ? TaskStates.Assigned
            : TaskStates.Created;
        var reason = state switch
        {
            TaskStates.Reported => assignments.Any(a => a.State == AssignmentStates.Reported && a.OutcomeCode != OutcomeCompleted) ? "partial-outcome" : "reported",
            TaskStates.Created => LastEndReason(assignments),
            _ => null,
        };

        var changed = false;
        if (task.State != state)
        {
            task.State = state;
            changed = true;
        }

        if (task.QueueReason != reason)
        {
            task.QueueReason = reason;
            task.QueueSince = reason is null ? null : now;
            changed = true;
        }

        if (changed)
        {
            _changed.Add(task);
        }
    }

    private static string LastEndReason(IReadOnlyList<AssignmentRecord> assignments)
    {
        var last = assignments.Where(a => a.EndedAt is not null).OrderByDescending(a => a.EndedAt).ThenByDescending(a => a.AssignedAt).FirstOrDefault();
        return last switch
        {
            { State: AssignmentStates.Rejected } => "rejected",
            { EndReason: "assignee-left" } => "assignee-left",
            _ => "unassigned",
        };
    }

    /// <summary>Ends an active assignment. An accepted one releases its participations and promotes the assignee's oldest waiting assignment (ADR-0024 rule 10).</summary>
    public async Task EndAsync(AssignmentRecord assignment, TaskRecord task, string reason, string actor, DateTimeOffset now, IReadOnlySet<Guid>? excluding, CancellationToken cancellationToken)
    {
        var wasAccepted = assignment.State == AssignmentStates.Accepted;
        var wasOffered = assignment.State == AssignmentStates.Offered;
        assignment.State = AssignmentStates.Ended;
        assignment.EndedAt = now;
        assignment.EndReason = reason;
        _changed.Add(task);
        if (wasAccepted)
        {
            var working = await WorkingAsync(assignment, excluding, cancellationToken).ConfigureAwait(false);
            if (!_workers.TryGetValue(task.Id, out var workers))
            {
                _workers[task.Id] = workers = [];
            }

            foreach (var id in working)
            {
                workers.Add(id);
                _notifications.Add(new FieldNotification(task.IncidentId, id, FieldNotificationCodes.AssignmentEnded, TaskId: task.Id, AssignmentId: assignment.Id, Data: Data(new { endReason = reason })));
            }

            await ReleaseAsync(assignment, task.Id, actor, now, excluding, cancellationToken).ConfigureAwait(false);
        }
        else if (wasOffered)
        {
            await PromoteAsync(assignment, task.Id, now, cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>After an accepted assignment stops being accepted: clear <c>taskId</c> of its participations and offer the assignee's oldest waiting assignment.</summary>
    public async Task ReleaseAsync(AssignmentRecord assignment, Guid taskId, string actor, DateTimeOffset now, IReadOnlySet<Guid>? excluding, CancellationToken cancellationToken)
    {
        var working = await WorkingAsync(assignment, excluding, cancellationToken).ConfigureAwait(false);
        await participation.SetTaskAsync(db, working, null, actor, now, cancellationToken).ConfigureAwait(false);

        await PromoteAsync(assignment, taskId, now, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// An assignment left the active states (accepted, offered): offer the assignee's oldest waiting assignment if the assignee holds no other offered or
    /// accepted one (ADR-0024 rule 10, FR-403 AC 2). An assignment that was only offered counts as active, so an assignee never holds two to answer.
    /// </summary>
    public async Task PromoteAsync(AssignmentRecord ended, Guid taskId, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var stillActive = await db.Assignments.AnyAsync(
            a => a.IncidentId == ended.IncidentId && a.AssigneeKind == ended.AssigneeKind && a.AssigneeId == ended.AssigneeId && a.Id != ended.Id
                && (a.State == AssignmentStates.Offered || a.State == AssignmentStates.Accepted), cancellationToken).ConfigureAwait(false);
        if (stillActive)
        {
            return;
        }

        var waiting = await db.Assignments
            .Where(a => a.IncidentId == ended.IncidentId && a.AssigneeKind == ended.AssigneeKind && a.AssigneeId == ended.AssigneeId && a.State == AssignmentStates.Waiting && a.TaskId != taskId)
            .OrderBy(a => a.AssignedAt).ThenBy(a => a.Id).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (waiting is not null)
        {
            waiting.State = AssignmentStates.Offered;
            var other = await db.Tasks.SingleAsync(t => t.Id == waiting.TaskId, cancellationToken).ConfigureAwait(false);
            await QueueOfferedAsync(waiting, other, cancellationToken).ConfigureAwait(false);
            Derive(other, await AssignmentsOfAsync(other.Id, cancellationToken).ConfigureAwait(false), now);
            _changed.Add(other);
        }
    }

    /// <summary>Accepts an offered assignment: its participations take the task, and a searcher already scanning makes the task in progress.</summary>
    public async Task AcceptedAsync(AssignmentRecord assignment, TaskRecord task, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var working = await WorkingAsync(assignment, null, cancellationToken).ConfigureAwait(false);
        await participation.SetTaskAsync(db, working, task.Id, actor, now, cancellationToken).ConfigureAwait(false);
        foreach (var id in working)
        {
            if ((await participation.GetAsync(id, cancellationToken).ConfigureAwait(false))?.State == "scanning")
            {
                task.InProgress = true; // FR-407 AC 1
            }
        }
    }

    /// <summary>Writes the changed tasks (one version increment each), their stream sequences and events, then the log entries. The transaction is open.</summary>
    public async Task SaveAsync(string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        foreach (var task in _changed.OrderBy(t => t.Id))
        {
            task.Version++;
            task.ChangedBy = actor;
            task.ChangedAt = now;
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        foreach (var task in _changed.OrderBy(t => t.Id))
        {
            var assignments = await db.Assignments.AsNoTracking().Where(a => a.TaskId == task.Id).OrderBy(a => a.AssignedAt).ThenBy(a => a.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
            var seq = await OperationsSequence.NextAsync(db, task.IncidentId, cancellationToken).ConfigureAwait(false);
            db.AddToOutbox(TaskService.UpdatedEvent(task, assignments, seq, now), time);
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        foreach (var draft in _logs)
        {
            await log.AppendAsync(db, draft, cancellationToken).ConfigureAwait(false);
        }

        foreach (var alert in _alerts)
        {
            await alerts.RaiseAsync(db, alert, cancellationToken).ConfigureAwait(false);
        }

        foreach (var notification in _notifications)
        {
            await downlink.NotifyAsync(db, notification, now, cancellationToken).ConfigureAwait(false);
        }
    }

    public static LogRef TaskRef(Guid taskId) => new() { Kind = "task", Id = taskId };

    public static LogRef AssigneeRef(AssignmentRecord a) => new() { Kind = a.AssigneeKind, Id = a.AssigneeId };

    public static JsonElement Data(object data) => LogEntryDraft.DataOf(data);

    // ---- reactions to participation changes (FR-407 AC 1, FR-411, ADR-0024 rule 12) ----

    /// <summary>
    /// A participation changed in the Participation module's transaction: scanning starts (in progress), a working participation ended (assignee left), a participation
    /// joined or left a team that works on a task. Returns the <c>taskId</c> each changed participation must carry.
    /// </summary>
    public async Task<IReadOnlyDictionary<Guid, Guid?>> OnParticipationsChangedAsync(IReadOnlyList<ParticipationChange> changes, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var overrides = new Dictionary<Guid, Guid?>();
        var ended = changes.Where(c => c.Ended).Select(c => c.ParticipationId).ToHashSet();
        foreach (var change in changes)
        {
            if (change.Ended && change.TaskId is not null)
            {
                overrides[change.ParticipationId] = null; // ADR-0024 rule 12: an ended participation no longer works on the task
            }

            // A participation that joins a team with an accepted assignment works on that task; one that leaves the team of its task stops (ADR-0024 rule 12).
            if (!change.Ended)
            {
                var teamTask = change.TeamId is { } teamId
                    ? await db.Assignments.Where(a => a.AssigneeKind == "team" && a.AssigneeId == teamId && a.State == AssignmentStates.Accepted).Select(a => (Guid?)a.TaskId).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false)
                    : null;
                if (teamTask is { } && await LeftOffAsync(change, cancellationToken).ConfigureAwait(false))
                {
                    teamTask = null; // ADR-0029: a change to the participation does not put a member back on the task
                }

                if (teamTask is { } joined && change.TaskId != joined)
                {
                    overrides[change.ParticipationId] = joined;
                }
                else if (change.TaskId is { } current)
                {
                    // Left the team whose accepted assignment gave it this task: it stops working on it (an individual assignment keeps it).
                    var teamAssignment = await db.Assignments.FirstOrDefaultAsync(a => a.TaskId == current && a.State == AssignmentStates.Accepted && a.AssigneeKind == "team", cancellationToken).ConfigureAwait(false);
                    var individual = await db.Assignments.AnyAsync(a => a.TaskId == current && a.State == AssignmentStates.Accepted && a.AssigneeKind == "participation" && a.AssigneeId == change.ParticipationId, cancellationToken).ConfigureAwait(false);
                    if (teamAssignment is not null && teamAssignment.AssigneeId != change.TeamId && !individual)
                    {
                        overrides[change.ParticipationId] = null;
                    }
                }
            }

            var taskId = change.Ended ? change.TaskId : overrides.TryGetValue(change.ParticipationId, out var overridden) ? overridden : change.TaskId; // an ended one is judged by the task it worked on
            if (taskId is not { } id)
            {
                continue;
            }

            var task = await db.Tasks.SingleOrDefaultAsync(t => t.Id == id, cancellationToken).ConfigureAwait(false);
            if (task is null || task.State is TaskStates.Closed or TaskStates.Suspended)
            {
                continue;
            }

            var assignments = await AssignmentsOfAsync(id, cancellationToken).ConfigureAwait(false);
            if (change.State == "scanning" && !change.Ended && !task.InProgress && assignments.Any(a => a.State == AssignmentStates.Accepted))
            {
                task.InProgress = true; // FR-407 AC 1: sticky until the accepted states are left
            }

            if (change.Ended)
            {
                foreach (var assignment in assignments.Where(a => a.State == AssignmentStates.Accepted))
                {
                    var working = await WorkingAsync(assignment, ended, cancellationToken).ConfigureAwait(false);
                    if (working.Count > 0)
                    {
                        continue;
                    }

                    // ADR-0029 rule 4: when the last member on the task leaves, the whole team works on it again.
                    if (assignment.AssigneeKind == "team" && (await ExcludedAsync(assignment.Id, cancellationToken).ConfigureAwait(false)).Count > 0)
                    {
                        await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM tasking.assignment_exclusion WHERE assignment_id = {assignment.Id}", cancellationToken).ConfigureAwait(false);
                        working = await WorkingAsync(assignment, ended, cancellationToken).ConfigureAwait(false);
                        if (working.Count > 0)
                        {
                            await participation.SetTaskAsync(db, working, task.Id, actor, now, cancellationToken).ConfigureAwait(false);
                            _changed.Add(task);
                            continue;
                        }
                    }

                    // FR-411: the last working participation ended without an outcome.
                    await EndAsync(assignment, task, "assignee-left", actor, now, ended, cancellationToken).ConfigureAwait(false);
                    _logs.Add(new LogEntryDraft(task.IncidentId, actor, LogEntryTypes.AssignmentAssigneeLeft, [TaskRef(task.Id), AssigneeRef(assignment)], Data(new { assignmentId = assignment.Id })));
                }
            }

            var before = (task.State, task.QueueReason, task.InProgress);
            Derive(task, assignments, now);
            if (before != (task.State, task.QueueReason, task.InProgress))
            {
                _changed.Add(task);
            }
        }

        return overrides;
    }

    private async Task<bool> LeftOffAsync(ParticipationChange change, CancellationToken cancellationToken)
    {
        var assignmentId = await db.Assignments.Where(a => a.AssigneeKind == "team" && a.AssigneeId == change.TeamId && a.State == AssignmentStates.Accepted)
            .Select(a => (Guid?)a.Id).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        return assignmentId is { } id && (await ExcludedAsync(id, cancellationToken).ConfigureAwait(false)).Contains(change.ParticipationId);
    }

    // ---- the end of the search (FR-211 AC 1, ADR-0024 rule 16) ----

    public async Task EndSearchAsync(Guid incidentId, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var tasks = await db.Tasks.Where(t => t.IncidentId == incidentId && t.State != TaskStates.Closed && t.State != TaskStates.Suspended).OrderBy(t => t.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        foreach (var task in tasks)
        {
            var assignments = await AssignmentsOfAsync(task.Id, cancellationToken).ConfigureAwait(false);
            foreach (var assignment in assignments.Where(a => AssignmentStates.IsActive(a.State)))
            {
                await EndAsync(assignment, task, "search-ended", actor, now, null, cancellationToken).ConfigureAwait(false);
            }

            var closes = task.State == TaskStates.Reported; // every reported task is closed, every other one suspended
            task.State = closes ? TaskStates.Closed : TaskStates.Suspended;
            if (closes)
            {
                task.ClosedAt = now;
            }
            else
            {
                task.SuspendedAt = now;
            }

            task.InProgress = false;
            task.QueueReason = null;
            task.QueueSince = null;
            _changed.Add(task);
            QueueTaskState(task, closes ? FieldNotificationCodes.TaskClosed : FieldNotificationCodes.TaskSuspended);
            _logs.Add(new LogEntryDraft(incidentId, actor, closes ? LogEntryTypes.TaskClosed : LogEntryTypes.TaskSuspended, [TaskRef(task.Id)], Data(new { cause = "search-ended" })));
        }
    }

    public static EventEnvelope Event(TaskRecord task, IReadOnlyList<AssignmentRecord> assignments, long seq, DateTimeOffset now) => TaskService.UpdatedEvent(task, assignments, seq, now);
}
