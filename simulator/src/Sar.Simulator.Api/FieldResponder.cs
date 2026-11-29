using System.Text.Json;
using Microsoft.Extensions.Logging;
using Sar.Contracts;
using Sar.Simulator.Core;

namespace Sar.Simulator.Api;

/// <summary>
/// The simulated field side of a run (S6-09, ADR-0024 rule 15, D2): it answers team invitations and offered assignments of the run's simulated searchers,
/// sends them to sweep the area of the task they work on, starts scanning when they become joined, reports outcomes after the configured time, and checks
/// searchers out as scheduled (FR-411). It reads the operations snapshot and answers only through the ICD-004 endpoints with the simulator's client credentials;
/// the positions of the searchers still go through the scanner interface (ADR-0011). Decisions are pure functions of the seed and the id (NFR-1105).
/// </summary>
internal sealed partial class FieldResponder(OperationsClient operations, SimulationRun run, FieldBehaviourRequest behaviour, TimeProvider time, ILogger logger)
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(1);
    private readonly HashSet<int> _checkedOut = [];

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var started = time.GetUtcNow();
        while (!cancellationToken.IsCancellationRequested)
        {
            try
            {
                await PollAsync(started, cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception error) when (error is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
            {
                LogPollFailed(error, run.RunId); // the next poll tries again
            }

            try
            {
                await Task.Delay(PollInterval, time, cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }

    /// <summary>One look at the incident and the answers that are due. Internal for tests.</summary>
    internal async Task PollAsync(DateTimeOffset started, CancellationToken cancellationToken)
    {
        var snapshot = await operations.GetOperationsSnapshotAsync(run.Request.IncidentId, cancellationToken).ConfigureAwait(false);
        var now = time.GetUtcNow();
        var seed = run.Request.Seed;
        var mine = run.Workers.ToDictionary(w => w.ParticipationId);
        var tasks = (snapshot.Tasks ?? []).ToDictionary(t => t.TaskId);

        foreach (var person in snapshot.Participants.Where(p => mine.ContainsKey(p.ParticipationId)))
        {
            var worker = mine[person.ParticipationId];
            worker.UpdateParticipation(person.State, person.Version);
            worker.SetTask(person.TaskId, person.TaskId is { } id && tasks.TryGetValue(id, out var task) ? PolygonOf(task) : null);
            if (behaviour.AutoScan && person.State == "joined")
            {
                await TryAsync(() => operations.ChangeParticipationStateAsync(person.ParticipationId, new ChangeParticipationStateRequest { TargetState = "scanning", ExpectedVersion = person.Version }, cancellationToken)).ConfigureAwait(false);
            }
        }

        foreach (var team in snapshot.Teams ?? [])
        {
            foreach (var invitation in team.Invitations.Where(i => mine.ContainsKey(i.ParticipationId) && now - i.InvitedAt >= Delay))
            {
                var accept = FieldDecisions.Accepts(seed, "invitation", invitation.InvitationId, behaviour.AcceptInvitationProbability);
                await TryAsync(() => operations.RespondToTeamInvitationAsync(invitation.InvitationId, new RespondToInvitationRequest { Accept = accept, ExpectedVersion = team.Version }, cancellationToken)).ConfigureAwait(false);
            }
        }

        foreach (var task in tasks.Values)
        {
            foreach (var assignment in task.Assignments)
            {
                if (!IsMine(assignment.Assignee, snapshot, mine))
                {
                    continue;
                }

                if (assignment.State == "offered" && now - assignment.AssignedAt >= Delay)
                {
                    var accept = FieldDecisions.Accepts(seed, "assignment", assignment.AssignmentId, behaviour.AcceptAssignmentProbability);
                    await TryAsync(() => operations.RespondToAssignmentAsync(
                        assignment.AssignmentId,
                        new RespondToAssignmentRequest { Accept = accept, Reason = accept ? null : "Simulated rejection", ExpectedVersion = task.Version },
                        cancellationToken)).ConfigureAwait(false);
                }
                else if (assignment.State == "accepted" && behaviour.ReportAfterSec is { } after && now - (assignment.RespondedAt ?? assignment.AssignedAt) >= TimeSpan.FromSeconds(after))
                {
                    var outcome = FieldDecisions.Outcome(seed, assignment.AssignmentId, behaviour.OutcomeCompletedWeight, behaviour.OutcomePartialWeight, behaviour.OutcomeNotCompletedWeight);
                    await TryAsync(() => operations.ReportAssignmentOutcomeAsync(
                        assignment.AssignmentId,
                        new ReportOutcomeRequest { Outcome = outcome, Reason = outcome == "completed" ? null : "Simulated: the area could not be covered", ExpectedVersion = task.Version },
                        cancellationToken)).ConfigureAwait(false);
                }
            }
        }

        foreach (var checkOut in behaviour.CheckOuts ?? [])
        {
            // The searcher's index in the run, from 1 (not the order of the names: personas have their own name prefixes).
            var worker = run.Workers.SingleOrDefault(w => w.Index == checkOut.Searcher);
            if (worker is null || _checkedOut.Contains(checkOut.Searcher) || now - started < TimeSpan.FromSeconds(checkOut.AfterSec))
            {
                continue;
            }

            var person = snapshot.Participants.SingleOrDefault(p => p.ParticipationId == worker.ParticipationId);
            if (person is null || (checkOut.OnlyWhileOnTask && person.TaskId is null))
            {
                continue;
            }

            if (await TryAsync(() => operations.ChangeParticipationStateAsync(person.ParticipationId, new ChangeParticipationStateRequest { TargetState = "checked-out", ExpectedVersion = person.Version }, cancellationToken)).ConfigureAwait(false))
            {
                _checkedOut.Add(checkOut.Searcher);
            }
        }
    }

    private TimeSpan Delay => TimeSpan.FromSeconds(behaviour.AnswerDelaySec);

    /// <summary>The assignee is the run's: a participation of the run, or a team whose members are all searchers of the run (ADR-0024 rule 15: a team without a leader is answered by the simulator).</summary>
    private static bool IsMine(AssignmentAssignee assignee, OperationsSnapshot snapshot, Dictionary<Guid, SearcherWorker> mine)
    {
        if (assignee.Kind == "participation")
        {
            return mine.ContainsKey(assignee.Id);
        }

        var members = snapshot.Participants.Where(p => p.TeamId == assignee.Id && p.State is not ("checked-out" or "removed" or "rejected")).ToList();
        return members.Count > 0 && members.All(m => mine.ContainsKey(m.ParticipationId));
    }

    private static List<GeoPoint>? PolygonOf(IncidentTask task)
    {
        if (task.Geometry is not { ValueKind: JsonValueKind.Object } geometry || !geometry.TryGetProperty("type", out var type) || type.GetString() != "Polygon")
        {
            return null;
        }

        try
        {
            return [.. geometry.GetProperty("coordinates")[0].EnumerateArray().Select(p => new GeoPoint(p[1].GetDouble(), p[0].GetDouble()))];
        }
        catch (Exception error) when (error is InvalidOperationException or KeyNotFoundException or IndexOutOfRangeException)
        {
            return null;
        }
    }

    /// <summary>A stale version or a rule that no longer applies is not an error of the simulator: the next poll sees the new state.</summary>
    private async Task<bool> TryAsync(Func<Task> call)
    {
        try
        {
            await call().ConfigureAwait(false);
            return true;
        }
        catch (SarApiException error) when ((int)error.Status is 404 or 409 or 422)
        {
            var reason = error.ReasonCode ?? $"http.{(int)error.Status}";
            LogSkipped(run.RunId, reason);
            return false;
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The field responder of run {RunId} could not poll; trying again")]
    private partial void LogPollFailed(Exception error, Guid runId);

    [LoggerMessage(Level = LogLevel.Debug, Message = "The field responder of run {RunId} skipped an answer: {ReasonCode}")]
    private partial void LogSkipped(Guid runId, string reasonCode);
}
