using Microsoft.EntityFrameworkCore;
using Sar.Contracts;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Participation.Contracts;
using Sar.Operations.Tasking.Contracts;

namespace Sar.Operations.Tasking;

/// <summary>Assignments, answers, outcomes, and suspension with their effects (FR-403, FR-404, FR-408, FR-410, FR-412; ADR-0024 rules 10 to 15; ICD-004 section 1.17).</summary>
internal sealed partial class TaskService
{
    public async Task<AssignmentInfo?> FindAssignmentAsync(Guid assignmentId, CancellationToken cancellationToken)
    {
        var assignment = await db.Assignments.AsNoTracking().SingleOrDefaultAsync(a => a.Id == assignmentId, cancellationToken).ConfigureAwait(false);
        if (assignment is null)
        {
            return null;
        }

        // The respondent is the participation itself, or a team's leader (ADR-0024 rule 15). A team without a leader has
        // no user who may answer; it is answered by a simulation only when every member is simulated.
        Guid? respondentId = assignment.AssigneeKind == "team"
            ? (await teams.GetAsync(assignment.AssigneeId, cancellationToken).ConfigureAwait(false))?.LeaderParticipationId
            : assignment.AssigneeId;
        IReadOnlyList<WorkingParticipation> people = respondentId is { } id
            ? (await participation.GetAsync(id, cancellationToken).ConfigureAwait(false)) is { } one ? [one] : []
            : await participation.ListTeamMembersAsync(assignment.AssigneeId, cancellationToken).ConfigureAwait(false);
        return new AssignmentInfo(assignment.Id, assignment.TaskId, assignment.IncidentId, people.Count > 0 && people.All(p => p.IsSimulated), respondentId);
    }

    public async Task<TaskResult> AssignAsync(Guid taskId, AssignTaskRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var (record, _, rejection) = await LoadAsync(taskId, request.ExpectedVersion, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return rejection!;
        }

        if (IsTerminal(record))
        {
            return TaskResult.Rejected(422, TaskReasonCodes.NotActive); // FR-412 AC 1
        }

        if (request.Assignee is not { } assignee || assignee.Kind is not ("team" or "participation"))
        {
            return TaskResult.Rejected(400, TaskReasonCodes.SchemaInvalid);
        }

        if (assignee.Kind == "participation")
        {
            var person = await participation.GetAsync(assignee.Id, cancellationToken).ConfigureAwait(false);
            if (person is null || person.IncidentId != record.IncidentId)
            {
                return TaskResult.Rejected(422, TaskReasonCodes.AssigneeInvalid);
            }

            if (string.Equals(person.TrustLevel, "casual", StringComparison.Ordinal))
            {
                return TaskResult.Rejected(422, TaskReasonCodes.AssigneeCasual); // FR-403 AC 1
            }

            if (person.State is "checked-out" or "removed" or "rejected" or "pending-approval" or "awaiting-team")
            {
                return TaskResult.Rejected(422, TaskReasonCodes.AssigneeInvalid);
            }
        }
        else if (await teams.GetAsync(assignee.Id, cancellationToken).ConfigureAwait(false) is not { } team || team.IncidentId != record.IncidentId)
        {
            return TaskResult.Rejected(422, TaskReasonCodes.AssigneeInvalid);
        }

        var assignments = await db.Assignments.Where(a => a.TaskId == taskId).ToListAsync(cancellationToken).ConfigureAwait(false);
        if (assignments.Any(a => a.AssigneeKind == assignee.Kind && a.AssigneeId == assignee.Id && AssignmentStates.IsActive(a.State)))
        {
            return TaskResult.Rejected(409, TaskReasonCodes.AssignmentDuplicate);
        }

        var now = Truncate(time.GetUtcNow());
        // An assignee answers one assignment at a time: an offered or accepted assignment of another task makes the new one wait (FR-403 AC 2).
        var busy = await db.Assignments.AnyAsync(a => a.IncidentId == record.IncidentId && a.AssigneeKind == assignee.Kind && a.AssigneeId == assignee.Id && (a.State == AssignmentStates.Accepted || a.State == AssignmentStates.Offered), cancellationToken).ConfigureAwait(false);
        var created = new AssignmentRecord
        {
            Id = Guid.NewGuid(),
            TaskId = taskId,
            IncidentId = record.IncidentId,
            AssigneeKind = assignee.Kind,
            AssigneeId = assignee.Id,
            State = busy ? AssignmentStates.Waiting : AssignmentStates.Offered, // FR-403 AC 2
            AssignedAt = now,
            AssignedBy = actor,
        };
        db.Assignments.Add(created);
        assignments.Add(created);
        return await RunAsync(record, actor, now, taskId, async engine =>
        {
            engine.Derive(record, assignments, now);
            engine.Touch(record);
            if (created.State == AssignmentStates.Offered)
            {
                await engine.QueueOfferedAsync(created, record, cancellationToken).ConfigureAwait(false);
            }

            engine.AddLog(new LogEntryDraft(record.IncidentId, actor, LogEntryTypes.TaskAssigned, [AssignmentEngine.TaskRef(taskId), AssignmentEngine.AssigneeRef(created)], AssignmentEngine.Data(new { assignmentId = created.Id, state = created.State })));
        }, cancellationToken).ConfigureAwait(false);
    }

    public async Task<TaskResult> CancelAssignmentAsync(Guid assignmentId, CancelAssignmentRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var (assignment, record, rejection) = await LoadAssignmentAsync(assignmentId, request.ExpectedVersion, cancellationToken).ConfigureAwait(false);
        if (assignment is null || record is null)
        {
            return rejection!;
        }

        if (!AssignmentStates.IsActive(assignment.State))
        {
            return TaskResult.Rejected(422, TaskReasonCodes.AssignmentNotActive);
        }

        var now = Truncate(time.GetUtcNow());
        return await RunAsync(record, actor, now, record.Id, async engine =>
        {
            await engine.EndAsync(assignment, record, "cancelled", actor, now, null, cancellationToken).ConfigureAwait(false);
            engine.Derive(record, await engine.AssignmentsOfAsync(record.Id, cancellationToken).ConfigureAwait(false), now);
            engine.AddLog(new LogEntryDraft(record.IncidentId, actor, LogEntryTypes.AssignmentCancelled, [AssignmentEngine.TaskRef(record.Id), AssignmentEngine.AssigneeRef(assignment)], AssignmentEngine.Data(new { assignmentId, state = assignment.State })));
        }, cancellationToken).ConfigureAwait(false);
    }

    public async Task<TaskResult> RespondAsync(Guid assignmentId, RespondToAssignmentRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var reason = request.Reason?.Trim();
        if (reason is { Length: 0 } or { Length: > 500 })
        {
            return TaskResult.Rejected(400, TaskReasonCodes.SchemaInvalid);
        }

        var (assignment, record, rejection) = await LoadAssignmentAsync(assignmentId, request.ExpectedVersion, cancellationToken).ConfigureAwait(false);
        if (assignment is null || record is null)
        {
            return rejection!;
        }

        if (assignment.State != AssignmentStates.Offered)
        {
            return TaskResult.Rejected(422, TaskReasonCodes.AssignmentNotOffered);
        }

        var now = Truncate(time.GetUtcNow());
        return await RunAsync(record, actor, now, record.Id, async engine =>
        {
            assignment.RespondedAt = now;
            if (request.Accept)
            {
                assignment.State = AssignmentStates.Accepted; // FR-404 AC 1
                await engine.AcceptedAsync(assignment, record, actor, now, cancellationToken).ConfigureAwait(false);
            }
            else
            {
                assignment.State = AssignmentStates.Rejected; // FR-404 AC 2: rejection is always allowed
                assignment.RejectReason = reason;
                assignment.EndedAt = now;
                await engine.PromoteAsync(assignment, record.Id, now, cancellationToken).ConfigureAwait(false);
            }

            engine.Touch(record);
            engine.Derive(record, await engine.AssignmentsOfAsync(record.Id, cancellationToken).ConfigureAwait(false), now);
            engine.AddAlert(AssignmentAlert(assignment, record, request.Accept ? AlertTypes.AssignmentAccepted : AlertTypes.AssignmentRejected, actor, now, new { assignmentId }, request.Accept ? null : reason));
            engine.AddLog(new LogEntryDraft(record.IncidentId, actor, LogEntryTypes.AssignmentAnswered, [AssignmentEngine.TaskRef(record.Id), AssignmentEngine.AssigneeRef(assignment)], AssignmentEngine.Data(new { assignmentId, accepted = request.Accept }), reason));
        }, cancellationToken).ConfigureAwait(false);
    }

    public async Task<TaskResult?> ReportCheckOutOutcomeAsync(Guid participationId, string outcome, string? reason, string actor, CancellationToken cancellationToken)
    {
        var assignment = await db.Assignments.AsNoTracking()
            .FirstOrDefaultAsync(a => a.AssigneeKind == "participation" && a.AssigneeId == participationId && a.State == AssignmentStates.Accepted, cancellationToken).ConfigureAwait(false);
        if (assignment is null)
        {
            return null;
        }

        var task = await db.Tasks.AsNoTracking().SingleAsync(t => t.Id == assignment.TaskId, cancellationToken).ConfigureAwait(false);
        // FR-408 AC 1 asks for a reason unless the work was completed; a check-out without one carries the code of its origin.
        var effectiveReason = string.IsNullOrWhiteSpace(reason) && !string.Equals(outcome, AssignmentEngine.OutcomeCompleted, StringComparison.Ordinal) ? "check-out" : reason;
        return await ReportOutcomeAsync(assignment.Id, new ReportOutcomeRequest { Outcome = outcome, Reason = effectiveReason, ExpectedVersion = task.Version }, actor, cancellationToken).ConfigureAwait(false);
    }

    public async Task<TaskResult> ReportOutcomeAsync(Guid assignmentId, ReportOutcomeRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var reason = request.Reason?.Trim();
        if (request.Outcome is not (AssignmentEngine.OutcomeCompleted or AssignmentEngine.OutcomePartial or AssignmentEngine.OutcomeNot) || reason is { Length: > 1000 })
        {
            return TaskResult.Rejected(400, TaskReasonCodes.SchemaInvalid);
        }

        var (assignment, record, rejection) = await LoadAssignmentAsync(assignmentId, request.ExpectedVersion, cancellationToken).ConfigureAwait(false);
        if (assignment is null || record is null)
        {
            return rejection!;
        }

        if (assignment.State != AssignmentStates.Accepted)
        {
            return TaskResult.Rejected(422, TaskReasonCodes.AssignmentNotAccepted);
        }

        if (request.Outcome != AssignmentEngine.OutcomeCompleted && string.IsNullOrEmpty(reason))
        {
            return TaskResult.Rejected(422, TaskReasonCodes.OutcomeReasonRequired); // FR-408 AC 1
        }

        var now = Truncate(time.GetUtcNow());
        var covered = await db.TaskCoverage.AsNoTracking().Where(c => c.TaskId == record.Id).Select(c => (double?)c.CoveredPct).SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        return await RunAsync(record, actor, now, record.Id, async engine =>
        {
            assignment.State = AssignmentStates.Reported;
            assignment.OutcomeCode = request.Outcome;
            assignment.OutcomeReason = reason;
            assignment.OutcomeCoveredPct = covered; // FR-408 AC 2, ADR-0024 rule 14: absent when coverage has not reported the task
            assignment.OutcomeReportedAt = now;
            assignment.EndedAt = now;
            await engine.ReleaseAsync(assignment, record.Id, actor, now, null, cancellationToken).ConfigureAwait(false);
            engine.Touch(record);
            engine.Derive(record, await engine.AssignmentsOfAsync(record.Id, cancellationToken).ConfigureAwait(false), now);
            engine.AddAlert(AssignmentAlert(assignment, record, AlertTypes.TaskOutcomeReported, actor, now, covered is null ? new { assignmentId, outcome = request.Outcome } : new { assignmentId, outcome = request.Outcome, coveredPct = covered }, null));
            engine.AddLog(new LogEntryDraft(record.IncidentId, actor, LogEntryTypes.AssignmentOutcomeReported, [AssignmentEngine.TaskRef(record.Id), AssignmentEngine.AssigneeRef(assignment)],
                AssignmentEngine.Data(new { assignmentId, outcome = request.Outcome, coveredPct = covered }), reason));
        }, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>An Info alert about an assignment (ICD-004 section 1.18): the participation or team of the assignee, the task, codes in <c>data</c>, the rejection reason in <c>text</c>.</summary>
    private static RaiseAlert AssignmentAlert(AssignmentRecord assignment, TaskRecord task, string type, string actor, DateTimeOffset now, object data, string? text) =>
        new(task.IncidentId, type, actor, now,
            ParticipationId: string.Equals(assignment.AssigneeKind, "participation", StringComparison.Ordinal) ? assignment.AssigneeId : null,
            TeamId: string.Equals(assignment.AssigneeKind, "team", StringComparison.Ordinal) ? assignment.AssigneeId : null,
            TaskId: task.Id, Text: text, Data: LogEntryDraft.DataOf(data));

    private async Task<TaskResult> SuspendCoreAsync(TaskRecord record, string? reason, string actor, CancellationToken cancellationToken)
    {
        var now = Truncate(time.GetUtcNow());
        return await RunAsync(record, actor, now, record.Id, async engine =>
        {
            foreach (var assignment in (await engine.AssignmentsOfAsync(record.Id, cancellationToken).ConfigureAwait(false)).Where(a => AssignmentStates.IsActive(a.State)))
            {
                await engine.EndAsync(assignment, record, "task-suspended", actor, now, null, cancellationToken).ConfigureAwait(false);
            }

            record.State = TaskStates.Suspended;
            record.SuspendedAt = now;
            record.SuspendReason = reason;
            record.InProgress = false;
            record.QueueReason = null;
            record.QueueSince = null;
            engine.Touch(record);
            engine.QueueTaskState(record, FieldNotificationCodes.TaskSuspended); // FR-412 AC 2
            engine.AddLog(new LogEntryDraft(record.IncidentId, actor, LogEntryTypes.TaskSuspended, [AssignmentEngine.TaskRef(record.Id)], AssignmentEngine.Data(new { cause = "c2" }), reason));
        }, cancellationToken).ConfigureAwait(false);
    }

    private async Task<(AssignmentRecord? Assignment, TaskRecord? Task, TaskResult? Rejection)> LoadAssignmentAsync(Guid assignmentId, long expectedVersion, CancellationToken cancellationToken)
    {
        var assignment = await db.Assignments.SingleOrDefaultAsync(a => a.Id == assignmentId, cancellationToken).ConfigureAwait(false);
        if (assignment is null)
        {
            return (null, null, TaskResult.Rejected(404, TaskReasonCodes.AssignmentNotFound));
        }

        var (record, _, rejection) = await LoadAsync(assignment.TaskId, expectedVersion, cancellationToken).ConfigureAwait(false);
        return record is null ? (null, null, rejection) : (assignment, record, null);
    }

    /// <summary>One transaction for an assignment command: the engine mutates, then the changed tasks, their events, and the log entries are written together (FR-902).</summary>
    private async Task<TaskResult> RunAsync(TaskRecord record, string actor, DateTimeOffset now, Guid taskId, Func<AssignmentEngine, Task> mutate, CancellationToken cancellationToken)
    {
        var engine = new AssignmentEngine(db, participation, log, alerts, downlink, teams, time);
        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
            await mutate(engine).ConfigureAwait(false);
            await engine.SaveAsync(actor, now, cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            var current = await db.Tasks.AsNoTracking().SingleAsync(t => t.Id == taskId, cancellationToken).ConfigureAwait(false);
            return TaskResult.VersionConflict(new VersionConflictData { CurrentVersion = current.Version, ChangedAt = current.ChangedAt, ChangedBy = current.ChangedBy });
        }

        return TaskResult.Ok(await ToTaskAsync(record, cancellationToken).ConfigureAwait(false));
    }

    public async Task<TaskResult> DistributeAsync(Guid assignmentId, Guid teamId, Guid leaderParticipationId, IReadOnlyCollection<Guid> memberIds, long expectedVersion, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(memberIds);
        var (assignment, record, rejection) = await LoadAssignmentAsync(assignmentId, expectedVersion, cancellationToken).ConfigureAwait(false);
        if (assignment is null)
        {
            return rejection!;
        }

        if (assignment.AssigneeKind != "team" || assignment.AssigneeId != teamId)
        {
            return TaskResult.Rejected(404, TaskReasonCodes.AssignmentNotFound);
        }

        if (assignment.State != AssignmentStates.Accepted)
        {
            return TaskResult.Rejected(422, TaskReasonCodes.AssignmentNotAccepted);
        }

        var members = (await participation.ListTeamMembersAsync(teamId, cancellationToken).ConfigureAwait(false)).Select(m => m.ParticipationId).ToList();
        if (memberIds.Any(id => !members.Contains(id)))
        {
            return TaskResult.Rejected(422, TaskReasonCodes.AssigneeInvalid);
        }

        // The leader always works on the task (ADR-0029 rule 2).
        var excluded = members.Where(id => id != leaderParticipationId && !memberIds.Contains(id)).ToHashSet();
        var now = time.GetUtcNow();
        return await RunAsync(record!, actor, now, record!.Id, async engine =>
        {
            if (await engine.DistributeAsync(assignment, record, members, excluded, actor, now, cancellationToken).ConfigureAwait(false))
            {
                engine.AddLog(new LogEntryDraft(record.IncidentId, actor, LogEntryTypes.AssignmentDistributed, [AssignmentEngine.TaskRef(record.Id), AssignmentEngine.AssigneeRef(assignment)],
                    AssignmentEngine.Data(new { assignmentId = assignment.Id, memberCount = members.Count - excluded.Count })));
            }
        }, cancellationToken).ConfigureAwait(false);
    }

    internal static Sar.Contracts.Assignment ToAssignment(AssignmentRecord a) => new()
    {
        AssignmentId = a.Id,
        Assignee = new AssignmentAssignee { Kind = a.AssigneeKind, Id = a.AssigneeId },
        State = a.State,
        AssignedAt = a.AssignedAt,
        AssignedBy = a.AssignedBy,
        RespondedAt = a.RespondedAt,
        RejectReason = a.RejectReason,
        Outcome = a.OutcomeCode is null || a.OutcomeReportedAt is null
            ? null
            : new AssignmentOutcome { Code = a.OutcomeCode, Reason = a.OutcomeReason, CoveredPct = a.OutcomeCoveredPct, ReportedAt = a.OutcomeReportedAt.Value },
        EndedAt = a.EndedAt,
        EndReason = a.EndReason,
    };
}
