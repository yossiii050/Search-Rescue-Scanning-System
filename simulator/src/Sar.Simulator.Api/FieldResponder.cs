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
    private readonly HashSet<int> _firedSteps = [];
    private readonly Dictionary<int, DrainState> _drains = [];
    private readonly Dictionary<int, DateTimeOffset> _silentUntil = [];
    private readonly Dictionary<Guid, PendingAck> _pendingAcks = [];
    private readonly Dictionary<Guid, long> _ackedThrough = [];
    private readonly Dictionary<Guid, DateTimeOffset> _lastPull = [];

    private sealed record DrainState(DateTimeOffset StartedAt, FieldStepRequest Step, int StepNumber)
    {
        public bool CriticalSent { get; set; }

        public bool Finished { get; set; }
    }

    private sealed class PendingAck
    {
        public DateTimeOffset Due { get; set; }

        public List<Guid> UserAcknowledged { get; } = [];
    }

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

        await RunStepsAsync(started, now, cancellationToken).ConfigureAwait(false);
        await ConsumeDownlinkAsync(now, cancellationToken).ConfigureAwait(false);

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

    /// <summary>The scripted actions that are due (S7-10): each happens once. Priority events go through telemetry only; a battery drain and a silence act on the searcher's own source.</summary>
    private async Task RunStepsAsync(DateTimeOffset started, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var steps = behaviour.Steps ?? [];
        for (var i = 0; i < steps.Count; i++)
        {
            var step = steps[i];
            var number = i + 1;
            var worker = run.Workers.SingleOrDefault(w => w.Index == step.Searcher);
            var begin = started + TimeSpan.FromSeconds(step.AfterSec);
            if (worker is null || now < begin)
            {
                continue;
            }

            switch (step.Action)
            {
                case FieldActions.BatteryDrain:
                    if (!_drains.TryGetValue(number, out var drain))
                    {
                        drain = new DrainState(begin, step, number);
                        _drains[number] = drain;
                    }

                    await AdvanceDrainAsync(worker, drain, now, cancellationToken).ConfigureAwait(false);
                    break;

                case FieldActions.GoSilent:
                    if (_firedSteps.Add(number))
                    {
                        worker.Pause();
                        if (step.DurationSec is { } silence)
                        {
                            _silentUntil[number] = begin + TimeSpan.FromSeconds(silence);
                        }
                    }
                    else if (_silentUntil.TryGetValue(number, out var until) && now >= until)
                    {
                        worker.Resume();
                        _silentUntil.Remove(number);
                    }

                    break;

                default:
                    if (_firedSteps.Contains(number))
                    {
                        break;
                    }

                    var cancels = step.CancelsStep is { } c ? FieldDecisions.StepEventId(run.Request.Seed, worker.ParticipationId, c) : (Guid?)null;
                    var eventId = FieldDecisions.StepEventId(run.Request.Seed, worker.ParticipationId, number);
                    if (await TrySendAsync(() => worker.Source.SendPriorityEventAsync(step.Action, step.Text, cancels, eventId, cancellationToken)).ConfigureAwait(false))
                    {
                        _firedSteps.Add(number); // a failed send is tried again at the next poll, with the same event id (NFR-303)
                    }

                    break;
            }
        }
    }

    private async Task AdvanceDrainAsync(SearcherWorker worker, DrainState drain, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (drain.Finished)
        {
            return;
        }

        var step = drain.Step;
        var progress = Math.Clamp((now - drain.StartedAt).TotalSeconds / step.DurationSec!.Value, 0, 1);
        var level = step.FromPct!.Value + ((step.ToPct!.Value - step.FromPct.Value) * progress);
        worker.Source.SetBattery(level);
        if (!drain.CriticalSent && level <= step.CriticalPct)
        {
            drain.CriticalSent = await TrySendAsync(() => worker.Source.SendPriorityEventAsync("battery-critical", null, null, FieldDecisions.StepEventId(run.Request.Seed, worker.ParticipationId, drain.StepNumber), cancellationToken)).ConfigureAwait(false);
        }

        if (progress >= 1 && (drain.CriticalSent || step.ToPct > step.CriticalPct))
        {
            drain.Finished = true;
            if (step.GoSilentWhenDone)
            {
                worker.Pause(); // the battery is depleted: nothing more is heard from the searcher (FR-511)
            }
        }
    }

    /// <summary>
    /// The downlink of every searcher of the run (S7-10, ICD-001 section 4): pulled now and then (the batch responses already deliver messages through the source,
    /// a push would too), each message processed once by <c>recipientSeq</c>, acknowledged as delivered after the delay, and a message that asks for it also as read
    /// unless the deterministic draw says the user never acknowledges it.
    /// </summary>
    private async Task ConsumeDownlinkAsync(DateTimeOffset now, CancellationToken cancellationToken)
    {
        foreach (var worker in run.Workers)
        {
            var id = worker.ParticipationId;
            if (worker.IsPaused)
            {
                continue; // a silent searcher (a scripted silence or a depleted battery) neither pulls nor acknowledges (FR-511)
            }

            if (worker.Source.Inbox.HasGap || (behaviour.DownlinkPullIntervalSec > 0 && (!_lastPull.TryGetValue(id, out var last) || now - last >= TimeSpan.FromSeconds(behaviour.DownlinkPullIntervalSec))))
            {
                _lastPull[id] = now;
                await TrySendAsync(async () => await worker.Source.PullDownlinkAsync(cancellationToken).ConfigureAwait(false)).ConfigureAwait(false);
            }

            foreach (var (_, info) in worker.Source.Inbox.Drain())
            {
                LogReceived(run.RunId, id, info.Type, info.RecipientSeq);
                worker.CountDownlink(info.Type);
                if (!_pendingAcks.TryGetValue(id, out var pending))
                {
                    pending = new PendingAck { Due = now + TimeSpan.FromSeconds(behaviour.AckDelaySec) };
                    _pendingAcks[id] = pending;
                }

                if (info.RequiresAck && FieldDecisions.Accepts(run.Request.Seed, "user-ack", info.MessageId, 1 - behaviour.NoAckProbability))
                {
                    pending.UserAcknowledged.Add(info.MessageId);
                }
            }

            if (_pendingAcks.TryGetValue(id, out var due) && now >= due.Due)
            {
                var through = worker.Source.Inbox.DrainedThroughSeq;
                var users = due.UserAcknowledged.ToList();
                if ((through > _ackedThrough.GetValueOrDefault(id) || users.Count > 0)
                    && await TrySendAsync(() => worker.Source.AcknowledgeDownlinkAsync(users, cancellationToken)).ConfigureAwait(false))
                {
                    _ackedThrough[id] = through;
                    due.UserAcknowledged.RemoveAll(users.Contains);
                    _pendingAcks.Remove(id);
                }
            }
        }
    }

    /// <summary>A rejected or unreachable call of the field is not fatal: it is tried again at the next poll.</summary>
    private async Task<bool> TrySendAsync(Func<Task> call)
    {
        try
        {
            await call().ConfigureAwait(false);
            return true;
        }
        catch (Exception error) when (error is SarApiException or HttpRequestException)
        {
            LogSkipped(run.RunId, error is SarApiException api ? api.ReasonCode ?? $"http.{(int)api.Status}" : "network.unavailable");
            return false;
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Run {RunId}: searcher {ParticipationId} received downlink message {Type} #{RecipientSeq}")]
    private partial void LogReceived(Guid runId, Guid participationId, string type, long recipientSeq);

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
