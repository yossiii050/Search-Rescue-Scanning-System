using Microsoft.EntityFrameworkCore;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.EventLog.Contracts;

namespace Sar.Operations.Participation;

/// <summary>
/// The alert triggers of the Participation module (ICD-004 section 1.18, ADR-0025 rules 9, 10): what changed in a unit of work is captured before it is
/// saved, and the alerts are raised or cleared through <see cref="IAlerts"/> in the same transaction.
/// </summary>
internal sealed class ParticipationAlerts
{
    private readonly List<(ParticipationRecord Record, bool IsNew, string? PreviousState)> _participations = [];
    private readonly List<(TeamRecord Team, bool IsNew, Guid? PreviousLeader, string PreviousMode, bool WasMissing)> _teams = [];

    /// <summary>Takes the "before" picture from the change tracker. Call it before the first <c>SaveChanges</c> of the unit of work.</summary>
    public static ParticipationAlerts Capture(ParticipationDbContext db, IReadOnlyList<ParticipationRecord> participations, IReadOnlyList<TeamRecord> teams)
    {
        var captured = new ParticipationAlerts();
        foreach (var participation in participations)
        {
            var entry = db.Entry(participation);
            var isNew = entry.State == EntityState.Added;
            captured._participations.Add((participation, isNew, isNew ? null : entry.Property(p => p.State).OriginalValue));
        }

        foreach (var team in teams)
        {
            var entry = db.Entry(team);
            var isNew = entry.State == EntityState.Added;
            captured._teams.Add((team, isNew, isNew ? null : entry.Property(t => t.LeaderParticipationId).OriginalValue,
                isNew ? team.SupervisionMode : entry.Property(t => t.SupervisionMode).OriginalValue, !isNew && entry.Property(t => t.LeaderMissingSince).OriginalValue is not null));
        }

        return captured;
    }

    public async Task RaiseAsync(IAlerts alerts, DbContext unitOfWork, IReadOnlyList<RaiseAlert> extra, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        foreach (var (record, isNew, previous) in _participations)
        {
            await RaiseForParticipationAsync(alerts, unitOfWork, record, isNew, previous, actor, now, cancellationToken).ConfigureAwait(false);
        }

        foreach (var (team, isNew, previousLeader, previousMode, wasMissing) in _teams)
        {
            if (isNew)
            {
                continue;
            }

            var missing = team.LeaderMissingSince is not null;
            if (missing && !wasMissing)
            {
                // FR-314 AC 1: one Warning per team without a leader, whatever the cause (ADR-0025 rule 9).
                await alerts.RaiseAsync(unitOfWork, new RaiseAlert(team.IncidentId, AlertTypes.TeamWithoutLeader, actor, now, TeamId: team.Id,
                    Data: LogEntryDraft.DataOf(new { cause = team.LeaderMissingCause ?? "removed" })), cancellationToken).ConfigureAwait(false);
            }
            else if ((wasMissing && !missing)
                || (team.LeaderParticipationId is not null && team.LeaderParticipationId != previousLeader)
                || (string.Equals(team.SupervisionMode, TeamModes.C2, StringComparison.Ordinal) && !string.Equals(previousMode, TeamModes.C2, StringComparison.Ordinal)))
            {
                // FR-314 AC 4: a leader is appointed, or the team is supervised by C2.
                await alerts.ResolveAsync(unitOfWork, new AlertSelector(team.IncidentId, AlertTypes.TeamWithoutLeader, TeamId: team.Id), AlertCauses.AutoCleared, null, null, now, cancellationToken).ConfigureAwait(false);
            }
        }

        foreach (var alert in extra)
        {
            await alerts.RaiseAsync(unitOfWork, alert, cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>
    /// The field notifications of the unit of work, queued in its transaction (ICD-004 section 1.20): <c>participation-released</c> to the released participation
    /// (FR-318 AC 1), <c>team-without-leader</c> to the members of a team that lost its leader (FR-314), and the ones the command asked for.
    /// </summary>
    public async Task NotifyAsync(IDownlink downlink, ParticipationDbContext db, DateTimeOffset now, CancellationToken cancellationToken)
    {
        foreach (var (record, isNew, previous) in _participations)
        {
            if (!isNew && record.State == ParticipationStates.CheckedOut && previous != ParticipationStates.CheckedOut && string.Equals(record.EndReason, "released", StringComparison.Ordinal))
            {
                await downlink.NotifyAsync(db, new FieldNotification(record.IncidentId, record.Id, FieldNotificationCodes.ParticipationReleased, TeamId: record.TeamId), now, cancellationToken).ConfigureAwait(false);
            }

            if (!isNew && record.State == ParticipationStates.Removed && previous != ParticipationStates.Removed)
            {
                await downlink.ParticipationRemovedAsync(db, record.IncidentId, record.Id, now, cancellationToken).ConfigureAwait(false); // FR-319 AC 1
            }
        }

        foreach (var (team, isNew, _, _, wasMissing) in _teams)
        {
            if (isNew || wasMissing || team.LeaderMissingSince is null)
            {
                continue;
            }

            var members = await db.Participations.AsNoTracking().Where(p => p.TeamId == team.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
            foreach (var member in members.Where(m => !ParticipationStates.IsTerminal(m.State)))
            {
                await downlink.NotifyAsync(db, new FieldNotification(team.IncidentId, member.Id, FieldNotificationCodes.TeamWithoutLeader, TeamId: team.Id,
                    Data: LogEntryDraft.DataOf(new { cause = team.LeaderMissingCause ?? "removed" })), now, cancellationToken).ConfigureAwait(false);
            }
        }

        var pending = db.PendingNotifications.ToList();
        db.PendingNotifications.Clear();
        foreach (var notification in pending)
        {
            await downlink.NotifyAsync(db, notification, now, cancellationToken).ConfigureAwait(false);
        }

        var confirmations = db.PendingCheckOutConfirmations.ToArray();
        db.PendingCheckOutConfirmations.Clear();
        foreach (var confirmation in confirmations)
        {
            await downlink.CheckOutConfirmedAsync(db, confirmation.IncidentId, confirmation.ParticipationId, confirmation.EventId, now, cancellationToken).ConfigureAwait(false);
        }
    }

    private static async Task RaiseForParticipationAsync(
        IAlerts alerts, DbContext unitOfWork, ParticipationRecord record, bool isNew, string? previous, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        async Task InfoAsync(string type, object? data = null) =>
            await alerts.RaiseAsync(unitOfWork, new RaiseAlert(record.IncidentId, type, actor, now, ParticipationId: record.Id, TeamId: record.TeamId,
                Data: data is null ? null : LogEntryDraft.DataOf(data)), cancellationToken).ConfigureAwait(false);

        if (isNew && record.State == ParticipationStates.PendingApproval)
        {
            await InfoAsync(AlertTypes.JoinRequestPending).ConfigureAwait(false);
        }
        else if ((isNew && record.State is ParticipationStates.Joined or ParticipationStates.AwaitingTeam)
            || (previous == ParticipationStates.PendingApproval && record.State is ParticipationStates.Joined or ParticipationStates.AwaitingTeam))
        {
            await InfoAsync(AlertTypes.ParticipantJoined).ConfigureAwait(false);
        }

        if (isNew && record.LowBatteryAtJoinPct is { } battery)
        {
            // FR-304 AC 4, ADR-0025 rule 10: below the incident's low-battery setting at join.
            await alerts.RaiseAsync(unitOfWork, new RaiseAlert(record.IncidentId, AlertTypes.LowBatteryAtJoin, actor, now, ParticipationId: record.Id,
                Data: LogEntryDraft.DataOf(new { batteryPct = battery })), cancellationToken).ConfigureAwait(false);
        }

        if (record.State == ParticipationStates.CheckedOut && previous != ParticipationStates.CheckedOut && !isNew && (record.EndReason is "checked-out" or "released"))
        {
            await InfoAsync(AlertTypes.ParticipantCheckedOut, new { endReason = record.EndReason }).ConfigureAwait(false);
        }
    }
}
