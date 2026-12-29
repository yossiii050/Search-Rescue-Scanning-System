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
using EventEnvelope = Sar.Messaging.EventEnvelope;
using ParticipationModel = Sar.Contracts.Participation;

namespace Sar.Operations.Participation;

/// <summary>
/// Teams (FR-309 to FR-315, ADR-0024 rules 2 to 6). Every command commits the changed teams and participations, their stream sequences,
/// their <c>team-upserted</c> and <c>participation-upserted</c> events, and the log entries in one transaction (ADR-0003 rule 2, FR-902).
/// </summary>
internal sealed class TeamService(ParticipationDbContext db, IIncidentDirectory incidents, IEventLog log, IAlerts alerts, IDownlink downlink, IEnumerable<IParticipationObserver> observers, TimeProvider time) : ITeamService, ITeamDirectory, ITeamSnapshotSource, ILastHeard
{
    public const string EventType = "sar.operations.team-upserted.v1";
    private const string TlQualified = "tl-qualified";
    private const string CasualLevel = "casual";

    public async Task<TeamInfo?> FindAsync(Guid teamId, CancellationToken cancellationToken)
    {
        var team = await db.Teams.AsNoTracking().SingleOrDefaultAsync(t => t.Id == teamId, cancellationToken).ConfigureAwait(false);
        return team is null ? null : new TeamInfo(team.Id, team.IncidentId);
    }

    public async Task<TeamInfo?> FindByInvitationAsync(Guid invitationId, CancellationToken cancellationToken)
    {
        var invitation = await db.TeamInvitations.AsNoTracking().SingleOrDefaultAsync(i => i.Id == invitationId, cancellationToken).ConfigureAwait(false);
        if (invitation is null)
        {
            return null;
        }

        var simulated = await db.Participations.AsNoTracking().Where(p => p.Id == invitation.ParticipationId).Select(p => p.IsSimulated).SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        return new TeamInfo(invitation.TeamId, invitation.IncidentId, simulated, invitation.ParticipationId);
    }

    public async Task<IReadOnlyList<FieldTeamInvitation>> ListInvitationsForAsync(Guid participationId, CancellationToken cancellationToken)
    {
        var rows = await db.TeamInvitations.AsNoTracking()
            .Where(i => i.ParticipationId == participationId)
            .Join(db.Teams, i => i.TeamId, t => t.Id, (i, t) => new { i.Id, i.InvitedAt, TeamId = t.Id, t.Name, t.Version })
            .OrderBy(r => r.InvitedAt)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return rows.Select(r => new FieldTeamInvitation { InvitationId = r.Id, TeamId = r.TeamId, TeamName = r.Name, TeamVersion = checked((int)r.Version) }).ToList();
    }

    public async Task<Team?> GetAsync(Guid teamId, CancellationToken cancellationToken)
    {
        var record = await db.Teams.AsNoTracking().SingleOrDefaultAsync(t => t.Id == teamId, cancellationToken).ConfigureAwait(false);
        return record is null ? null : ToTeam(record, await InvitationsOfAsync(record.Id, cancellationToken).ConfigureAwait(false));
    }

    public async Task<IReadOnlyList<Team>> ListAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var records = await db.Teams.AsNoTracking().Where(t => t.IncidentId == incidentId).OrderBy(t => t.CreatedAt).ThenBy(t => t.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        var invitations = await db.TeamInvitations.AsNoTracking().Where(i => i.IncidentId == incidentId).OrderBy(i => i.InvitedAt).ThenBy(i => i.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        return [.. records.Select(r => ToTeam(r, invitations.Where(i => i.TeamId == r.Id)))];
    }

    Task<IReadOnlyList<Team>> ITeamSnapshotSource.GetTeamsAsync(Guid incidentId, CancellationToken cancellationToken) => ListAsync(incidentId, cancellationToken);

    public async Task<TeamResult> CreateAsync(Guid incidentId, CreateTeamRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var existing = await db.Teams.AsNoTracking().SingleOrDefaultAsync(t => t.IncidentId == incidentId && t.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
        if (existing is not null)
        {
            return TeamResult.Ok(ToTeam(existing, await InvitationsOfAsync(existing.Id, cancellationToken).ConfigureAwait(false)));
        }

        if (await OpenIncidentRejectionAsync(incidentId, cancellationToken).ConfigureAwait(false) is { } rejection)
        {
            return rejection;
        }

        var name = request.Name?.Trim();
        if (string.IsNullOrEmpty(name) || name.Length > 60)
        {
            return TeamResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
        }

        var key = name.ToUpperInvariant();
        if (await db.Teams.AnyAsync(t => t.IncidentId == incidentId && t.NameKey == key, cancellationToken).ConfigureAwait(false))
        {
            return TeamResult.Rejected(409, ParticipationReasonCodes.TeamNameTaken);
        }

        var now = Truncate(time.GetUtcNow());
        var team = new TeamRecord
        {
            Id = Guid.NewGuid(),
            IncidentId = incidentId,
            RequestId = request.RequestId,
            Name = name,
            NameKey = key,
            SupervisionMode = TeamModes.TeamLeader,
            CreatedAt = now,
            ChangedAt = now,
            ChangedBy = actor,
            Version = 1,
        };
        db.Teams.Add(team);
        try
        {
            await CommitAsync([], [team], [Draft(incidentId, actor, LogEntryTypes.TeamCreated, [TeamRef(team.Id)], LogEntryDraft.DataOf(new { name }))], now, cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            db.ChangeTracker.Clear();
            var winner = await db.Teams.AsNoTracking().SingleOrDefaultAsync(t => t.IncidentId == incidentId && t.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
            return winner is null ? TeamResult.Rejected(409, ParticipationReasonCodes.TeamNameTaken) : TeamResult.Ok(ToTeam(winner, []));
        }

        return TeamResult.Ok(ToTeam(team, []), 201);
    }

    public async Task<TeamResult> EditAsync(Guid teamId, EditTeamRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var (team, rejection) = await LoadTeamAsync(teamId, request.ExpectedVersion, cancellationToken).ConfigureAwait(false);
        if (team is null)
        {
            return rejection!;
        }

        var name = request.Name?.Trim();
        if ((request.Name is null && request.SupervisionMode is null) || (name is not null && (name.Length is 0 or > 60))
            || (request.SupervisionMode is not null && request.SupervisionMode is not (TeamModes.TeamLeader or TeamModes.C2)))
        {
            return TeamResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
        }

        var changes = new List<(string Field, object? Old, object? New)>();
        if (name is not null && !string.Equals(name, team.Name, StringComparison.Ordinal))
        {
            var key = name.ToUpperInvariant();
            if (await db.Teams.AnyAsync(t => t.IncidentId == team.IncidentId && t.NameKey == key && t.Id != team.Id, cancellationToken).ConfigureAwait(false))
            {
                return TeamResult.Rejected(409, ParticipationReasonCodes.TeamNameTaken);
            }

            changes.Add(("name", team.Name, name));
            team.Name = name;
            team.NameKey = key;
        }

        if (request.SupervisionMode is { } mode && !string.Equals(mode, team.SupervisionMode, StringComparison.Ordinal))
        {
            changes.Add(("supervisionMode", team.SupervisionMode, mode));
            team.SupervisionMode = mode;
            if (mode == TeamModes.C2)
            {
                team.LeaderMissingSince = null; // FR-314 AC 3
            }
        }

        var now = Truncate(time.GetUtcNow());
        Touch(team, actor, now);
        await CommitAsync([], [team], [Draft(team.IncidentId, actor, LogEntryTypes.TeamChanged, [TeamRef(team.Id)], LogEntryDraft.ChangesData([.. changes]))], now, cancellationToken).ConfigureAwait(false);
        return TeamResult.Ok(ToTeam(team, await InvitationsOfAsync(team.Id, cancellationToken).ConfigureAwait(false)));
    }

    public async Task<TeamResult> AppointLeaderAsync(Guid teamId, AppointLeaderRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var (team, rejection) = await LoadTeamAsync(teamId, request.ExpectedVersion, cancellationToken).ConfigureAwait(false);
        if (team is null)
        {
            return rejection!;
        }

        var participation = await db.Participations.SingleOrDefaultAsync(p => p.Id == request.ParticipationId && p.IncidentId == team.IncidentId, cancellationToken).ConfigureAwait(false);
        if (participation is null)
        {
            return TeamResult.Rejected(404, ParticipationReasonCodes.NotFound);
        }

        if (ParticipationStates.IsTerminal(participation.State))
        {
            return TeamResult.Rejected(422, ParticipationReasonCodes.Terminal);
        }

        if (!string.Equals(participation.TrustLevel, TlQualified, StringComparison.Ordinal))
        {
            return TeamResult.Rejected(422, ParticipationReasonCodes.LeaderNotQualified); // FR-309 AC 1
        }

        if (participation.State == ParticipationStates.PendingApproval)
        {
            return TeamResult.Rejected(422, ParticipationReasonCodes.NotApproved);
        }

        if (participation.TeamId is { } other && other != team.Id)
        {
            return TeamResult.Rejected(422, ParticipationReasonCodes.MemberOfOtherTeam); // ADR-0024 rule 3: C2 moves it first
        }

        var replaced = team.LeaderParticipationId;
        if (replaced is not null && request.Replace != true)
        {
            return TeamResult.Rejected(409, ParticipationReasonCodes.LeaderAlreadyAppointed); // FR-309 AC 2
        }

        var now = Truncate(time.GetUtcNow());
        var teams = new List<TeamRecord> { team };
        var parts = new List<ParticipationRecord>();
        if (participation.TeamId is null)
        {
            await JoinAsync(participation, team.Id, actor, now, teams, cancellationToken).ConfigureAwait(false);
        }

        parts.Add(participation); // a new leader is on the team's task again if left off (ADR-0029 rule 2)
        team.LeaderParticipationId = participation.Id;
        team.LeaderMissingSince = null;
        Touch(team, actor, now);
        var refs = new List<LogRef> { TeamRef(team.Id), new() { Kind = "participation", Id = participation.Id } };
        if (replaced is { } former && former != participation.Id)
        {
            refs.Add(new LogRef { Kind = "participation", Id = former });
        }

        await CommitAsync(parts, teams.Distinct().ToList(), [Draft(team.IncidentId, actor, LogEntryTypes.TeamLeaderAppointed, refs, LogEntryDraft.DataOf(new { replaced = replaced is not null }))], now, cancellationToken).ConfigureAwait(false);
        return TeamResult.Ok(ToTeam(team, await InvitationsOfAsync(team.Id, cancellationToken).ConfigureAwait(false)));
    }

    public async Task<TeamResult> InviteAsync(Guid teamId, InviteToTeamRequest request, string actor, CancellationToken cancellationToken, Guid? inviterParticipationId = null)
    {
        ArgumentNullException.ThrowIfNull(request);
        var (team, rejection) = await LoadTeamAsync(teamId, request.ExpectedVersion, cancellationToken).ConfigureAwait(false);
        if (team is null)
        {
            return rejection!;
        }

        var participation = await db.Participations.AsNoTracking().SingleOrDefaultAsync(p => p.Id == request.ParticipationId && p.IncidentId == team.IncidentId, cancellationToken).ConfigureAwait(false);
        if (participation is null)
        {
            return TeamResult.Rejected(404, ParticipationReasonCodes.NotFound);
        }

        if (ParticipationStates.IsTerminal(participation.State))
        {
            return TeamResult.Rejected(422, ParticipationReasonCodes.Terminal);
        }

        if (participation.State == ParticipationStates.PendingApproval)
        {
            return TeamResult.Rejected(422, ParticipationReasonCodes.NotApproved);
        }

        if (participation.TeamId is not null)
        {
            return TeamResult.Rejected(422, ParticipationReasonCodes.MemberOfOtherTeam); // FR-310 AC 4
        }

        if (await db.TeamInvitations.AnyAsync(i => i.TeamId == team.Id && i.ParticipationId == participation.Id, cancellationToken).ConfigureAwait(false))
        {
            return TeamResult.Rejected(409, ParticipationReasonCodes.InvitationPending);
        }

        var now = Truncate(time.GetUtcNow());
        var invitation = new TeamInvitationRecord { Id = Guid.NewGuid(), TeamId = team.Id, IncidentId = team.IncidentId, ParticipationId = participation.Id, InvitedBy = actor, InvitedByParticipationId = inviterParticipationId, InvitedAt = now };
        db.TeamInvitations.Add(invitation);
        Touch(team, actor, now);
        db.PendingNotifications.Add(new FieldNotification(team.IncidentId, participation.Id, FieldNotificationCodes.TeamInvitation, TeamId: team.Id, InvitationId: invitation.Id)); // FR-310 AC 1
        try
        {
            await CommitAsync([], [team], [Draft(team.IncidentId, actor, LogEntryTypes.TeamInvitationSent, [TeamRef(team.Id), new LogRef { Kind = "participation", Id = participation.Id }], LogEntryDraft.DataOf(new { invitationId = invitation.Id }))], now, cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            db.ChangeTracker.Clear();
            return TeamResult.Rejected(409, ParticipationReasonCodes.InvitationPending); // C2 and the leader invited the same person at once
        }

        return TeamResult.Ok(ToTeam(team, await InvitationsOfAsync(team.Id, cancellationToken).ConfigureAwait(false)));
    }

    public async Task<TeamResult> RespondAsync(Guid invitationId, RespondToInvitationRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var invitation = await db.TeamInvitations.SingleOrDefaultAsync(i => i.Id == invitationId, cancellationToken).ConfigureAwait(false);
        if (invitation is null)
        {
            return TeamResult.Rejected(404, ParticipationReasonCodes.InvitationNotFound);
        }

        var (team, rejection) = await LoadTeamAsync(invitation.TeamId, request.ExpectedVersion, cancellationToken).ConfigureAwait(false);
        if (team is null)
        {
            return rejection!;
        }

        var participation = await db.Participations.SingleAsync(p => p.Id == invitation.ParticipationId, cancellationToken).ConfigureAwait(false);
        var now = Truncate(time.GetUtcNow());
        var teams = new List<TeamRecord> { team };
        var parts = new List<ParticipationRecord>();
        if (request.Accept)
        {
            if (ParticipationStates.IsTerminal(participation.State))
            {
                return TeamResult.Rejected(422, ParticipationReasonCodes.Terminal);
            }

            if (participation.TeamId is not null)
            {
                return TeamResult.Rejected(422, ParticipationReasonCodes.MemberOfOtherTeam);
            }

            await JoinAsync(participation, team.Id, actor, now, teams, cancellationToken, answeringInvitation: true).ConfigureAwait(false); // FR-310 AC 2
            parts.Add(participation);
        }

        db.TeamInvitations.Remove(invitation);
        Touch(team, actor, now);
        if (!request.Accept && invitation.InvitedByParticipationId is { } inviter && inviter != participation.Id)
        {
            // FR-310 AC 3, ICD-004 section 1.20: the inviting Team Leader, when the inviter was one; C2 has its alert.
            db.PendingNotifications.Add(new FieldNotification(team.IncidentId, inviter, FieldNotificationCodes.TeamInvitationDeclined, TeamId: team.Id, InvitationId: invitationId));
        }

        var refs = new List<LogRef> { TeamRef(team.Id), new() { Kind = "participation", Id = participation.Id } };
        var declined = request.Accept ? [] : new List<RaiseAlert>
        {
            new(team.IncidentId, AlertTypes.TeamInvitationDeclined, actor, now, ParticipationId: participation.Id, TeamId: team.Id, Data: LogEntryDraft.DataOf(new { invitationId })), // FR-310 AC 3
        };
        await CommitAsync(parts, teams.Distinct().ToList(), [Draft(team.IncidentId, actor, LogEntryTypes.TeamInvitationAnswered, refs, LogEntryDraft.DataOf(new { invitationId, accepted = request.Accept }))], declined, now, cancellationToken).ConfigureAwait(false);
        return TeamResult.Ok(ToTeam(team, await InvitationsOfAsync(team.Id, cancellationToken).ConfigureAwait(false)));
    }

    public async Task<LedTeam?> FindLedByAsync(Guid leaderParticipationId, CancellationToken cancellationToken) =>
        await db.Teams.AsNoTracking()
            .Where(t => t.LeaderParticipationId == leaderParticipationId
                && db.Participations.Any(p => p.Id == leaderParticipationId && p.TeamId == t.Id && p.EndedAt == null))
            .Select(t => new LedTeam(t.Id, t.IncidentId))
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);

    public async Task<IReadOnlyList<RosterEntry>> ListRosterAsync(Guid teamId, CancellationToken cancellationToken) =>
        await db.Database.SqlQuery<RosterEntry>(
            $"""
            SELECT p.id AS "ParticipationId", p.display_name AS "DisplayName", p.state AS "State", COALESCE(h.comm_status, 'ok') AS "CommStatus",
                   h.lat AS "Lat", h.lon AS "Lon", h.accuracy_m AS "HorizontalAccuracyM", h.device_time AS "PositionTime", p.task_id AS "TaskId",
                   COALESCE(h.low_accuracy, false) AS "LowAccuracy", h.battery_pct AS "BatteryPct", h.is_charging AS "IsCharging"
            FROM participation.participations p
            LEFT JOIN participation.member_heard h ON h.participation_id = p.id
            WHERE p.team_id = {teamId} AND p.ended_at IS NULL
            ORDER BY p.display_name, p.id
            """).ToListAsync(cancellationToken).ConfigureAwait(false);

    public async Task<HeardPosition?> GetPositionAsync(Guid participationId, CancellationToken cancellationToken) =>
        (await db.Database.SqlQuery<HeardPosition>(
            $"""
            SELECT lat AS "Lat", lon AS "Lon", accuracy_m AS "HorizontalAccuracyM"
            FROM participation.member_heard
            WHERE participation_id = {participationId} AND lat IS NOT NULL
            """).ToListAsync(cancellationToken).ConfigureAwait(false)).SingleOrDefault();

    public async Task<FieldInvitableList?> ListInvitableAsync(Guid teamId, CancellationToken cancellationToken)
    {
        var team = await db.Teams.AsNoTracking().SingleOrDefaultAsync(t => t.Id == teamId, cancellationToken).ConfigureAwait(false);
        if (team is null)
        {
            return null;
        }

        string[] invitable = [ParticipationStates.AwaitingTeam, ParticipationStates.Joined, ParticipationStates.Scanning, ParticipationStates.Paused];
        var invited = db.TeamInvitations.Where(i => i.TeamId == teamId).Select(i => i.ParticipationId);
        var items = await db.Participations.AsNoTracking()
            .Where(p => p.IncidentId == team.IncidentId && p.TeamId == null && invitable.Contains(p.State) && !invited.Contains(p.Id))
            .OrderBy(p => p.DisplayName).ThenBy(p => p.Id)
            .Select(p => new FieldInvitableParticipant { ParticipationId = p.Id, DisplayName = p.DisplayName, State = p.State })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return new FieldInvitableList { Items = items, TeamVersion = team.Version };
    }

    public async Task<IReadOnlyList<FieldJoinRequest>> ListJoinRequestsAsync(Guid incidentId, CancellationToken cancellationToken) =>
        await db.Participations.AsNoTracking()
            .Where(p => p.IncidentId == incidentId && p.State == ParticipationStates.PendingApproval && p.TrustLevel == CasualLevel)
            .OrderBy(p => p.StateChangedAt).ThenBy(p => p.Id)
            .Select(p => new FieldJoinRequest { ParticipationId = p.Id, DisplayName = p.DisplayName, RequestedAt = p.StateChangedAt, Version = p.Version })
            .ToListAsync(cancellationToken).ConfigureAwait(false);

    public async Task<TeamResult> ApproveIntoTeamAsync(Guid participationId, Guid teamId, Guid leaderParticipationId, long expectedVersion, string actor, CancellationToken cancellationToken)
    {
        var participation = await db.Participations.SingleOrDefaultAsync(p => p.Id == participationId, cancellationToken).ConfigureAwait(false);
        var team = await db.Teams.SingleOrDefaultAsync(t => t.Id == teamId, cancellationToken).ConfigureAwait(false);
        if (participation is null || team is null || participation.IncidentId != team.IncidentId)
        {
            return TeamResult.Rejected(404, ParticipationReasonCodes.NotFound);
        }

        if (participation.Version != expectedVersion)
        {
            return new TeamResult(null, null, 409, ParticipationReasonCodes.VersionConflict, new VersionConflictData { CurrentVersion = participation.Version, ChangedAt = participation.StateChangedAt, ChangedBy = participation.ChangedBy }); // FR-709
        }

        if (await OpenIncidentRejectionAsync(participation.IncidentId, cancellationToken).ConfigureAwait(false) is { } closed)
        {
            return closed;
        }

        if (participation.State != ParticipationStates.PendingApproval)
        {
            return TeamResult.Rejected(422, ParticipationReasonCodes.NotPending);
        }

        if (team.LeaderParticipationId != leaderParticipationId)
        {
            return TeamResult.Rejected(404, ParticipationReasonCodes.NotFound);
        }

        // Written unchanged so that its concurrency token is checked: a leader replaced meanwhile fails the approval.
        db.Entry(team).Property(t => t.Version).IsModified = true;

        var now = Truncate(time.GetUtcNow());
        var teams = new List<TeamRecord>();
        participation.State = ParticipationStates.AwaitingTeam; // FR-305 AC 3, and at once into the leader's team (AC 4)
        await JoinAsync(participation, team.Id, actor, now, teams, cancellationToken).ConfigureAwait(false);
        await QueueTeamChangedAsync(participation, null, team.Id, cancellationToken).ConfigureAwait(false);
        var approved = Draft(participation.IncidentId, actor, LogEntryTypes.ParticipationApproved, [new LogRef { Kind = "participation", Id = participation.Id }], LogEntryDraft.EmptyData);
        var moved = Draft(participation.IncidentId, actor, LogEntryTypes.ParticipationTeamChanged, [new LogRef { Kind = "participation", Id = participation.Id }, TeamRef(team.Id)], LogEntryDraft.ChangesData(("teamId", (Guid?)null, (Guid?)team.Id)));
        try
        {
            await CommitAsync([participation], teams.Distinct().ToList(), [approved, moved], now, cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            var current = await db.Participations.AsNoTracking().SingleAsync(p => p.Id == participationId, cancellationToken).ConfigureAwait(false);
            return new TeamResult(null, null, 409, ParticipationReasonCodes.VersionConflict, new VersionConflictData { CurrentVersion = current.Version, ChangedAt = current.StateChangedAt, ChangedBy = current.ChangedBy }); // FR-709
        }

        return TeamResult.Ok(ToParticipation(participation));
    }

    public async Task<TeamResult> MoveParticipationAsync(Guid participationId, ChangeParticipationTeamRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        Guid? target;
        if (request.TeamId.ValueKind == JsonValueKind.Null)
        {
            target = null;
        }
        else if (request.TeamId.ValueKind == JsonValueKind.String && Guid.TryParse(request.TeamId.GetString(), out var parsed))
        {
            target = parsed;
        }
        else
        {
            return TeamResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
        }

        var participation = await db.Participations.SingleOrDefaultAsync(p => p.Id == participationId, cancellationToken).ConfigureAwait(false);
        if (participation is null)
        {
            return TeamResult.Rejected(404, ParticipationReasonCodes.NotFound);
        }

        if (participation.Version != request.ExpectedVersion)
        {
            return new TeamResult(null, null, 409, ParticipationReasonCodes.VersionConflict, new VersionConflictData { CurrentVersion = participation.Version, ChangedAt = participation.StateChangedAt, ChangedBy = participation.ChangedBy }); // FR-709
        }

        if (await OpenIncidentRejectionAsync(participation.IncidentId, cancellationToken).ConfigureAwait(false) is { } closed)
        {
            return closed;
        }

        if (ParticipationStates.IsTerminal(participation.State))
        {
            return TeamResult.Rejected(422, ParticipationReasonCodes.Terminal);
        }

        if (participation.State == ParticipationStates.PendingApproval)
        {
            return TeamResult.Rejected(422, ParticipationReasonCodes.NotApproved);
        }

        var previous = participation.TeamId;
        if (previous == target)
        {
            return TeamResult.Ok(ToParticipation(participation)); // nothing to change
        }

        TeamRecord? destination = null;
        if (target is { } destinationId)
        {
            destination = await db.Teams.SingleOrDefaultAsync(t => t.Id == destinationId && t.IncidentId == participation.IncidentId, cancellationToken).ConfigureAwait(false);
            if (destination is null)
            {
                return TeamResult.Rejected(404, ParticipationReasonCodes.TeamNotFound);
            }
        }
        else if (string.Equals(participation.TrustLevel, CasualLevel, StringComparison.Ordinal)
            && participation.State is ParticipationStates.Scanning or ParticipationStates.Paused)
        {
            return TeamResult.Rejected(422, ParticipationReasonCodes.CasualMustStayInTeam); // FR-311 AC 3
        }

        var now = Truncate(time.GetUtcNow());
        var teams = new List<TeamRecord>();
        var logs = new List<LogEntryDraft>();
        if (previous is { } oldId)
        {
            var oldTeam = await db.Teams.SingleAsync(t => t.Id == oldId, cancellationToken).ConfigureAwait(false);
            if (oldTeam.LeaderParticipationId == participation.Id)
            {
                MarkLeaderMissing(oldTeam, participation.Id, "moved", actor, now, logs);
                teams.Add(oldTeam);
            }
        }

        if (destination is not null)
        {
            await JoinAsync(participation, destination.Id, actor, now, teams, cancellationToken).ConfigureAwait(false);
        }
        else
        {
            participation.TeamId = null;
            participation.ChangedBy = actor;
            participation.Version++;
            await WithdrawInvitationsAsync(participation.Id, actor, now, teams, cancellationToken).ConfigureAwait(false);
        }

        var teamRefs = new List<LogRef> { new() { Kind = "participation", Id = participation.Id } };
        teamRefs.AddRange(new[] { previous, target }.Where(id => id is not null).Select(id => TeamRef(id!.Value)));
        await QueueTeamChangedAsync(participation, previous, target, cancellationToken).ConfigureAwait(false); // FR-313 AC 1
        logs.Insert(0, Draft(participation.IncidentId, actor, LogEntryTypes.ParticipationTeamChanged, teamRefs, LogEntryDraft.ChangesData(("teamId", previous, target))));
        await CommitAsync([participation], teams.Distinct().ToList(), logs, now, cancellationToken).ConfigureAwait(false);
        return TeamResult.Ok(ToParticipation(participation));
    }

    /// <summary><c>team-changed</c> to the moved participation and to the leaders of the old and the new team (FR-313 AC 1).</summary>
    private async Task QueueTeamChangedAsync(ParticipationRecord participation, Guid? oldTeamId, Guid? newTeamId, CancellationToken cancellationToken)
    {
        var ids = new[] { oldTeamId, newTeamId }.Where(id => id is not null).Select(id => id!.Value).ToList();
        var leaders = await db.Teams.AsNoTracking().Where(t => ids.Contains(t.Id)).Select(t => t.LeaderParticipationId).ToListAsync(cancellationToken).ConfigureAwait(false);
        var recipients = new[] { (Guid?)participation.Id }.Concat(leaders).Where(id => id is not null).Select(id => id!.Value).Distinct();
        foreach (var recipient in recipients)
        {
            db.PendingNotifications.Add(new FieldNotification(participation.IncidentId, recipient, FieldNotificationCodes.TeamChanged, TeamId: newTeamId ?? oldTeamId,
                Data: LogEntryDraft.DataOf(new { participationId = participation.Id, fromTeamId = oldTeamId, toTeamId = newTeamId })));
        }
    }

    /// <summary>Gives the participation its team; an awaiting-team participation becomes joined (FR-310 AC 2); its other invitations are withdrawn.</summary>
    private async Task JoinAsync(ParticipationRecord participation, Guid teamId, string actor, DateTimeOffset now, List<TeamRecord> changedTeams, CancellationToken cancellationToken, bool answeringInvitation = false)
    {
        participation.TeamId = teamId;
        if (participation.State == ParticipationStates.AwaitingTeam)
        {
            participation.State = ParticipationStates.Joined;
            participation.StateChangedAt = now;
        }

        participation.ChangedBy = actor;
        participation.Version++;
        // A member has no pending invitation, not even to its own team (ICD-004 section 1.15); the invitation being answered is removed by the caller.
        await WithdrawInvitationsAsync(participation.Id, actor, now, changedTeams, cancellationToken, exceptTeam: answeringInvitation ? teamId : null).ConfigureAwait(false);
    }

    private async Task WithdrawInvitationsAsync(Guid participationId, string actor, DateTimeOffset now, List<TeamRecord> changedTeams, CancellationToken cancellationToken, Guid? exceptTeam = null)
    {
        var pending = await db.TeamInvitations.Where(i => i.ParticipationId == participationId && i.TeamId != exceptTeam).ToListAsync(cancellationToken).ConfigureAwait(false);
        foreach (var invitation in pending)
        {
            db.TeamInvitations.Remove(invitation);
            var team = changedTeams.SingleOrDefault(t => t.Id == invitation.TeamId) ?? await db.Teams.SingleAsync(t => t.Id == invitation.TeamId, cancellationToken).ConfigureAwait(false);
            if (!changedTeams.Contains(team))
            {
                changedTeams.Add(team);
            }

            Touch(team, actor, now);
        }
    }

    /// <summary>
    /// A participation ended (checked out, released, removed) or left: its invitations are withdrawn and a team it led becomes leaderless (FR-314 AC 2).
    /// Returns the teams that changed; their log entries are added to <paramref name="logs"/>.
    /// </summary>
    internal static async Task<List<TeamRecord>> OnLeftAsync(ParticipationDbContext db, ParticipationRecord participation, string cause, string actor, DateTimeOffset now, List<LogEntryDraft> logs, CancellationToken cancellationToken)
    {
        var changed = new List<TeamRecord>();
        var led = await db.Teams.Where(t => t.LeaderParticipationId == participation.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        foreach (var team in led)
        {
            MarkLeaderMissing(team, participation.Id, cause, actor, now, logs);
            changed.Add(team);
        }

        var pending = await db.TeamInvitations.Where(i => i.ParticipationId == participation.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        foreach (var invitation in pending)
        {
            db.TeamInvitations.Remove(invitation);
            var team = changed.SingleOrDefault(t => t.Id == invitation.TeamId) ?? await db.Teams.SingleAsync(t => t.Id == invitation.TeamId, cancellationToken).ConfigureAwait(false);
            if (!changed.Contains(team))
            {
                changed.Add(team);
            }

            Touch(team, actor, now);
        }

        return changed;
    }

    private static void MarkLeaderMissing(TeamRecord team, Guid formerLeader, string cause, string actor, DateTimeOffset now, List<LogEntryDraft> logs)
    {
        team.LeaderParticipationId = null;
        team.LeaderMissingCause = cause;
        if (!string.Equals(team.SupervisionMode, TeamModes.C2, StringComparison.Ordinal))
        {
            team.LeaderMissingSince = now; // ADR-0024 rule 4; the Warning alert is raised in the commit (ParticipationAlerts)
        }

        Touch(team, actor, now);
        logs.Add(Draft(team.IncidentId, actor, LogEntryTypes.TeamLeaderMissing, [TeamRef(team.Id), new LogRef { Kind = "participation", Id = formerLeader }], LogEntryDraft.DataOf(new { cause })));
    }

    private async Task<(TeamRecord? Team, TeamResult? Rejection)> LoadTeamAsync(Guid teamId, long expectedVersion, CancellationToken cancellationToken)
    {
        var team = await db.Teams.SingleOrDefaultAsync(t => t.Id == teamId, cancellationToken).ConfigureAwait(false);
        if (team is null)
        {
            return (null, TeamResult.Rejected(404, ParticipationReasonCodes.TeamNotFound));
        }

        if (team.Version != expectedVersion)
        {
            return (null, TeamResult.VersionConflict(new VersionConflictData { CurrentVersion = team.Version, ChangedAt = team.ChangedAt, ChangedBy = team.ChangedBy })); // FR-709
        }

        return (await OpenIncidentRejectionAsync(team.IncidentId, cancellationToken).ConfigureAwait(false)) is { } closed ? (null, closed) : (team, null);
    }

    private async Task<TeamResult?> OpenIncidentRejectionAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var incident = await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return TeamResult.Rejected(404, IncidentReasonCodes.NotFound);
        }

        return string.Equals(incident.State, "open", StringComparison.Ordinal) ? null : TeamResult.Rejected(422, IncidentReasonCodes.NotOpen);
    }

    /// <summary>One transaction: participations and teams (already changed in the tracker), their stream sequences and events, then the log entries.</summary>
    internal Task CommitAsync(IReadOnlyList<ParticipationRecord> participations, IReadOnlyList<TeamRecord> teams, IReadOnlyList<LogEntryDraft> logs, DateTimeOffset now, CancellationToken cancellationToken) =>
        CommitAsync(participations, teams, logs, [], now, cancellationToken);

    internal async Task CommitAsync(IReadOnlyList<ParticipationRecord> participations, IReadOnlyList<TeamRecord> teams, IReadOnlyList<LogEntryDraft> logs, IReadOnlyList<RaiseAlert> extraAlerts, DateTimeOffset now, CancellationToken cancellationToken)
    {
        await CommitAsync(db, incidents, log, alerts, downlink, observers, time, participations, teams, logs, extraAlerts, now, cancellationToken).ConfigureAwait(false);
    }

    internal static async Task CommitAsync(
        ParticipationDbContext db, IIncidentDirectory incidents, IEventLog log, IAlerts alerts, IDownlink downlink, IEnumerable<IParticipationObserver> observers, TimeProvider time, IReadOnlyList<ParticipationRecord> participations, IReadOnlyList<TeamRecord> teams, IReadOnlyList<LogEntryDraft> logs, IReadOnlyList<RaiseAlert> extraAlerts, DateTimeOffset now, CancellationToken cancellationToken)
    {
        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
            var triggers = ParticipationAlerts.Capture(db, participations, teams);
            var teamsBefore = participations.ToDictionary(p => p.Id, p => db.Entry(p).Property(x => x.TeamId).OriginalValue);
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false); // entity changes first, so the invitations below are the new ones
            var actor = logs.Count > 0 ? logs[0].Actor : "system";
            await ApplyObserversAsync(db, observers, participations, teamsBefore, actor, now, cancellationToken).ConfigureAwait(false);
            foreach (var participation in participations)
            {
                var seq = await OperationsSequence.NextAsync(db, participation.IncidentId, cancellationToken).ConfigureAwait(false);
                // FR-515: the incident's sequence lock is held, so an end of search or a disconnect that committed meanwhile is visible now.
                if (SafetyTracking.Covers(participation.State) && SafetyTracking.Applies(await incidents.FindAsync(participation.IncidentId, cancellationToken).ConfigureAwait(false)))
                {
                    SafetyTracking.Open(participation, now);
                }

                db.AddToOutbox(ParticipationService.UpdatedEvent(participation, seq, now), time);
            }

            foreach (var team in teams)
            {
                var seq = await OperationsSequence.NextAsync(db, team.IncidentId, cancellationToken).ConfigureAwait(false);
                var invitations = await db.TeamInvitations.AsNoTracking().Where(i => i.TeamId == team.Id).OrderBy(i => i.InvitedAt).ThenBy(i => i.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
                db.AddToOutbox(UpdatedEvent(team, invitations, seq, now), time);
            }

            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            foreach (var draft in logs)
            {
                await log.AppendAsync(db, draft, cancellationToken).ConfigureAwait(false);
            }

            await triggers.RaiseAsync(alerts, db, extraAlerts, actor, now, cancellationToken).ConfigureAwait(false);
            await triggers.NotifyAsync(downlink, db, now, cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            throw;
        }
        finally
        {
            db.PendingNotifications.Clear();
            db.PendingCheckOutConfirmations.Clear();
        }
    }

    /// <summary>
    /// Lets the observers (the Tasking module) react in this transaction: scanning started, the participation ended, a team joined (ADR-0024 rule 12).
    /// They return the <c>taskId</c> the changed participations must carry; it is applied before the events are written.
    /// </summary>
    private static async Task ApplyObserversAsync(ParticipationDbContext db, IEnumerable<IParticipationObserver> observers, IReadOnlyList<ParticipationRecord> participations, Dictionary<Guid, Guid?> teamsBefore, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (participations.Count == 0)
        {
            return;
        }

        var changes = participations.Select(p => new ParticipationChange(p.Id, p.IncidentId, p.State, ParticipationStates.IsTerminal(p.State), p.TeamId, p.TaskId, teamsBefore[p.Id])).ToList();
        foreach (var observer in observers)
        {
            var overrides = await observer.OnChangedAsync(db, changes, actor, now, cancellationToken).ConfigureAwait(false);
            foreach (var participation in participations)
            {
                if (overrides.TryGetValue(participation.Id, out var taskId) && taskId != participation.TaskId)
                {
                    participation.TaskId = taskId;
                    participation.Version++;
                }
            }
        }
    }

    internal static EventEnvelope UpdatedEvent(TeamRecord team, IEnumerable<TeamInvitationRecord> invitations, long seq, DateTimeOffset now) => new()
    {
        Id = Guid.NewGuid(),
        Type = EventType,
        Source = "operations",
        Time = now,
        IncidentId = team.IncidentId,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(ToTeam(team, invitations), ContractJson.Options),
    };

    internal static Team ToTeam(TeamRecord r, IEnumerable<TeamInvitationRecord> invitations) => new()
    {
        TeamId = r.Id,
        IncidentId = r.IncidentId,
        Name = r.Name,
        LeaderParticipationId = r.LeaderParticipationId,
        SupervisionMode = r.SupervisionMode,
        LeaderMissingSince = r.LeaderMissingSince,
        Invitations = [.. invitations.OrderBy(i => i.InvitedAt).ThenBy(i => i.Id).Select(i => new TeamInvitation { InvitationId = i.Id, ParticipationId = i.ParticipationId, InvitedBy = i.InvitedBy, InvitedAt = i.InvitedAt })],
        CreatedAt = r.CreatedAt,
        Version = r.Version,
    };

    private static ParticipationModel ToParticipation(ParticipationRecord r) => new()
    {
        ParticipationId = r.Id,
        IncidentId = r.IncidentId,
        DisplayName = r.DisplayName,
        State = r.State,
        TrustLevel = r.TrustLevel,
        IsSimulated = r.IsSimulated,
        Qualifications = r.Qualifications,
        Appointments = r.Appointments,
        TeamId = r.TeamId,
        TaskId = r.TaskId,
        EndReason = r.EndReason,
        AccountedFor = r.AccountedForAt is { } at ? new ParticipationAccountedFor { Note = r.AccountedForNote!, By = r.AccountedForBy!, At = at } : null,
        Version = r.Version,
    };

    private async Task<List<TeamInvitationRecord>> InvitationsOfAsync(Guid teamId, CancellationToken cancellationToken) =>
        await db.TeamInvitations.AsNoTracking().Where(i => i.TeamId == teamId).ToListAsync(cancellationToken).ConfigureAwait(false);

    private static void Touch(TeamRecord team, string actor, DateTimeOffset now)
    {
        team.Version++;
        team.ChangedBy = actor;
        team.ChangedAt = now;
    }

    private static LogRef TeamRef(Guid teamId) => new() { Kind = "team", Id = teamId };

    private static LogEntryDraft Draft(Guid incidentId, string actor, string type, IReadOnlyList<LogRef> refs, JsonElement data) => new(incidentId, actor, type, refs, data);

    private static DateTimeOffset Truncate(DateTimeOffset value) =>
        new(value.UtcTicks - (value.UtcTicks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
}
