using Microsoft.EntityFrameworkCore;
using Sar.Contracts;
using ParticipationModel = Sar.Contracts.Participation;

namespace Sar.Operations.Participation.Contracts;

/// <summary>What the API needs to know about a participation to authorize a command on it.</summary>
public sealed record ParticipationInfo(Guid ParticipationId, Guid IncidentId, bool IsSimulated);

/// <summary>Identity read-model values used to create a human participation (ICD-004 section 1.21).</summary>
public sealed record FieldJoiner(Guid UserId, string DisplayName, string TrustLevel, IReadOnlyList<string> QualificationCodes);

/// <summary>Outcome of a participation command: the participation, or a rejection with status and reason code (ICD-004 sections 1.3, 1.4).</summary>
/// <param name="Participation">The created or changed participation.</param>
/// <param name="Status">HTTP status to answer.</param>
/// <param name="ReasonCode">Reason code of a rejection.</param>
/// <param name="Conflict">Present for <c>concurrency.version-conflict</c> (ADR-0015 rule 3).</param>
public sealed record ParticipationResult(ParticipationModel? Participation, int Status, string? ReasonCode, VersionConflictData? Conflict)
{
    public static ParticipationResult Ok(ParticipationModel participation, int status = 200) => new(participation, status, null, null);

    public static ParticipationResult Rejected(int status, string reasonCode) => new(null, status, reasonCode, null);

    public static ParticipationResult VersionConflict(VersionConflictData data) => new(null, 409, ParticipationReasonCodes.VersionConflict, data);
}

/// <summary>Counts for the incident list (FR-216): participations not in a terminal state (<c>checked-out</c>, <c>rejected</c>, <c>removed</c>).</summary>
public interface IParticipationCounts
{
    Task<IReadOnlyDictionary<Guid, int>> CountActiveAsync(IReadOnlyCollection<Guid> incidentIds, CancellationToken cancellationToken);
}

/// <summary>Use cases of the Participation module that the API exposes (simulated participations only in Sprint 2).</summary>
public interface IParticipationService
{
    Task<ParticipationInfo?> FindAsync(Guid participationId, CancellationToken cancellationToken);

    Task<ParticipationInfo?> FindOwnedAsync(Guid participationId, Guid userId, CancellationToken cancellationToken);

    Task<ParticipationModel?> GetOwnedAsync(Guid participationId, Guid userId, CancellationToken cancellationToken);

    Task<IReadOnlyDictionary<Guid, Sar.Contracts.FieldParticipationReference>> ListOwnedActiveAsync(Guid userId, IReadOnlyCollection<Guid> incidentIds, CancellationToken cancellationToken);

    Task<ParticipationResult> JoinAsync(Guid incidentId, Sar.Contracts.JoinRequest request, FieldJoiner joiner, CancellationToken cancellationToken);

    /// <summary>Creates a simulated participation (state <c>joined</c>, trust level <c>trained</c>); a repeated request id returns the original.</summary>
    Task<ParticipationResult> CreateSimulatedAsync(Guid incidentId, CreateSimulatedParticipationRequest request, string createdBy, CancellationToken cancellationToken);

    Task<ParticipationResult> ChangeStateAsync(Guid participationId, ChangeParticipationStateRequest request, string changedBy, CancellationToken cancellationToken);

    /// <summary><c>pending-approval</c> to <c>awaiting-team</c> (FR-305 AC 3).</summary>
    Task<ParticipationResult> ApproveAsync(Guid participationId, ApproveParticipationRequest request, string actor, CancellationToken cancellationToken);

    /// <summary><c>pending-approval</c> to <c>rejected</c> (FR-305 AC 5).</summary>
    Task<ParticipationResult> RejectAsync(Guid participationId, RejectParticipationRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>Any non-terminal state to <c>checked-out</c> with <c>endReason = released</c> (FR-318).</summary>
    Task<ParticipationResult> ReleaseAsync(Guid participationId, ReleaseParticipationRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>Any non-terminal state to <c>removed</c> (FR-319).</summary>
    Task<ParticipationResult> RemoveAsync(Guid participationId, RemoveParticipationRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>
    /// Ends a participation as <c>checked-out</c> on behalf of the field (the <c>check-out</c> priority event, FR-317). Idempotent: an ended participation is
    /// returned unchanged. There is no <c>expectedVersion</c>, the participant's own action wins.
    /// </summary>
    Task<ParticipationResult> CheckOutAsync(Guid participationId, Guid eventId, string actor, CancellationToken cancellationToken);

    /// <summary>Marks a removed participation accounted for, with a mandatory note (FR-212 AC 2).</summary>
    Task<ParticipationResult> MarkAccountedForAsync(Guid participationId, MarkAccountedForRequest request, string actor, CancellationToken cancellationToken);
}

/// <summary>
/// Accountability (FR-212) and the effects of closing on participations (FR-214), for the Incident module. A separate interface from
/// <see cref="IParticipationService"/> because the latter needs the incident lookup and the Incident module needs this one.
/// </summary>
public interface IParticipationAccountability
{
    /// <summary>Every participation of the incident not in a terminal state (<c>checked-out</c>, <c>rejected</c>, <c>removed</c>), FR-212 AC 1.</summary>
    Task<IReadOnlyList<AccountabilityItem>> ListAsync(Guid incidentId, CancellationToken cancellationToken);

    /// <summary>
    /// Moves every non-terminal participation to <c>checked-out</c> with <c>endReason = incident-closed</c> and <c>endedAt = closedAt</c> (FR-214), inside the
    /// transaction of <paramref name="unitOfWork"/> (the incident close): participation rows, their stream sequences, events, and log entries commit together.
    /// Returns the participations that were moved.
    /// </summary>
    Task<IReadOnlyList<AccountabilityItem>> EndAllAsync(DbContext unitOfWork, Guid incidentId, DateTimeOffset closedAt, string actor, CancellationToken cancellationToken);
}

/// <summary>Whether command can phone a participant (FR-511 AC 2). The number itself is read only with the accountability list (NFR-702).</summary>
public interface IParticipationContacts
{
    Task<bool> HasPhoneAsync(Guid participationId, CancellationToken cancellationToken);

    /// <summary>
    /// The numbers of these participations, for the field views of the own team only (FR-1004); a participation without a known number is
    /// left out.
    /// </summary>
    Task<IReadOnlyDictionary<Guid, string>> PhonesAsync(IReadOnlyCollection<Guid> participationIds, CancellationToken cancellationToken);

    /// <summary>The Team Leader as a member of <paramref name="teamId"/> sees them (FR-1004); null when they are no longer in the team.</summary>
    Task<LeaderContact?> LeaderAsync(Guid leaderParticipationId, Guid teamId, CancellationToken cancellationToken);
}

/// <param name="DisplayName">The leader's display name.</param>
/// <param name="Phone">Null when none is known.</param>
public sealed record LeaderContact(string DisplayName, string? Phone);

/// <summary>Reason codes of the Participation module (ICD-004 sections 1.3, 1.4).</summary>
public static class ParticipationReasonCodes
{
    public const string NotFound = "participation.not-found";
    public const string TransitionNotAllowed = "participation.transition-not-allowed";
    public const string VersionConflict = "concurrency.version-conflict";
    public const string NotAcceptingJoins = "incident.not-accepting-joins";
    public const string TeamRequired = "participation.team-required";
    public const string NotPending = "participation.not-pending";
    public const string Terminal = "participation.terminal";
    public const string NotRemoved = "participation.not-removed";
    public const string AlreadyAccountedFor = "participation.already-accounted-for";
    public const string NotApproved = "participation.not-approved";
    public const string CasualMustStayInTeam = "participation.casual-must-stay-in-team";
    public const string TeamNotFound = "team.not-found";
    public const string InvitationNotFound = "team-invitation.not-found";
    public const string TeamNameTaken = "team.name-taken";
    public const string LeaderNotQualified = "team.leader-not-qualified";
    public const string LeaderAlreadyAppointed = "team.leader-already-appointed";
    public const string MemberOfOtherTeam = "team.member-of-other-team";
    public const string InvitationPending = "team.invitation-pending";
    public const string AppointmentTaken = "participation.appointment-taken";
    public const string AlreadyActive = "participation.already-active";
    public const string RejoinNotAllowed = "participation.rejoin-not-allowed";
}

/// <summary>Outcome of a team command: the team or the participation, or a rejection (ICD-004 section 1.15).</summary>
public sealed record TeamResult(Team? Team, ParticipationModel? Participation, int Status, string? ReasonCode, VersionConflictData? Conflict)
{
    public static TeamResult Ok(Team team, int status = 200) => new(team, null, status, null, null);

    public static TeamResult Ok(ParticipationModel participation) => new(null, participation, 200, null, null);

    public static TeamResult Rejected(int status, string reasonCode) => new(null, null, status, reasonCode, null);

    public static TeamResult VersionConflict(VersionConflictData data) => new(null, null, 409, ParticipationReasonCodes.VersionConflict, data);
}

/// <summary>What the API needs to authorize a command on a team or invitation.</summary>
/// <param name="TeamId">Team id.</param>
/// <param name="IncidentId">Incident of the team.</param>
/// <param name="InviteeIsSimulated">For an invitation: whether the invited participation is simulated (the respondent rule, ICD-004 section 1.15).</param>
/// <param name="InviteeParticipationId">For an invitation: the invited participation.</param>
public sealed record TeamInfo(Guid TeamId, Guid IncidentId, bool InviteeIsSimulated = false, Guid InviteeParticipationId = default);

/// <summary>Teams and their membership (FR-309 to FR-315, ADR-0024 rules 2 to 6). Teams live in the Participation module.</summary>
public interface ITeamService
{
    Task<TeamInfo?> FindAsync(Guid teamId, CancellationToken cancellationToken);

    Task<TeamInfo?> FindByInvitationAsync(Guid invitationId, CancellationToken cancellationToken);

    Task<TeamResult> CreateAsync(Guid incidentId, CreateTeamRequest request, string actor, CancellationToken cancellationToken);

    Task<TeamResult> EditAsync(Guid teamId, EditTeamRequest request, string actor, CancellationToken cancellationToken);

    Task<TeamResult> AppointLeaderAsync(Guid teamId, AppointLeaderRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>Invites a participant; <paramref name="inviterParticipationId"/> is the Team Leader who invited, absent for C2.</summary>
    Task<TeamResult> InviteAsync(Guid teamId, InviteToTeamRequest request, string actor, CancellationToken cancellationToken, Guid? inviterParticipationId = null);

    /// <summary>The approved participants without a team or a pending invitation of this team (FR-310); null for an unknown team.</summary>
    Task<FieldInvitableList?> ListInvitableAsync(Guid teamId, CancellationToken cancellationToken);

    Task<TeamResult> RespondAsync(Guid invitationId, RespondToInvitationRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>Direct move by C2 (FR-313); <c>request.TeamId</c> is a guid string or JSON null.</summary>
    Task<TeamResult> MoveParticipationAsync(Guid participationId, ChangeParticipationTeamRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>The team that the participation leads now, or <see langword="null"/> (ICD-004 section 1.22, FR-112).</summary>
    Task<LedTeam?> FindLedByAsync(Guid leaderParticipationId, CancellationToken cancellationToken);

    /// <summary>The non-terminal members of the team with what the roster shows of them (FR-316, ADR-0028).</summary>
    Task<IReadOnlyList<RosterEntry>> ListRosterAsync(Guid teamId, CancellationToken cancellationToken);

    /// <summary>The Casual join requests of the incident that wait for approval, oldest first (FR-316 AC 2).</summary>
    Task<IReadOnlyList<FieldJoinRequest>> ListJoinRequestsAsync(Guid incidentId, CancellationToken cancellationToken);

    /// <summary>Approves a pending request into the team in one transaction: it becomes Joined (FR-305 AC 4).</summary>
    Task<TeamResult> ApproveIntoTeamAsync(Guid participationId, Guid teamId, Guid leaderParticipationId, long expectedVersion, string actor, CancellationToken cancellationToken);
}

/// <summary>The newest position that <c>operations</c> heard of a participation (ADR-0028 rule 5).</summary>
public interface ILastHeard
{
    Task<HeardPosition?> GetPositionAsync(Guid participationId, CancellationToken cancellationToken);
}

public sealed record HeardPosition(double Lat, double Lon, double HorizontalAccuracyM);

/// <summary>A team as its leader's commands need it.</summary>
public sealed record LedTeam(Guid TeamId, Guid IncidentId);

/// <summary>One member of a team with the newest position and communication status that <c>operations</c> heard of (ADR-0028).</summary>
public sealed record RosterEntry(
    Guid ParticipationId, string DisplayName, string State, string CommStatus,
    double? Lat, double? Lon, double? HorizontalAccuracyM, DateTimeOffset? PositionTime, Guid? TaskId = null,
    bool LowAccuracy = false, double? BatteryPct = null, bool? IsCharging = null);

/// <summary>Read access to teams for other modules and the snapshot (public interface, ADR-0002 rule 3).</summary>
public interface ITeamDirectory
{
    Task<Team?> GetAsync(Guid teamId, CancellationToken cancellationToken);

    Task<IReadOnlyList<Team>> ListAsync(Guid incidentId, CancellationToken cancellationToken);

    /// <summary>The pending invitations of a participation, oldest first, as the invitee sees them (FR-310 AC 1).</summary>
    Task<IReadOnlyList<Sar.Contracts.FieldTeamInvitation>> ListInvitationsForAsync(Guid participationId, CancellationToken cancellationToken);
}

/// <summary>A participation as the Tasking module needs to see it (ADR-0024 rules 10, 12): who works on an assignment.</summary>
public sealed record WorkingParticipation(Guid ParticipationId, Guid IncidentId, string State, string TrustLevel, bool IsSimulated, Guid? TeamId, Guid? TaskId);

/// <summary>Public interface of the Participation module for the Tasking module (ADR-0002 rule 3, ADR-0024 rule 12).</summary>
public interface IParticipationTasking
{
    Task<WorkingParticipation?> GetAsync(Guid participationId, CancellationToken cancellationToken);

    /// <summary>The non-terminal members of a team (the participations that work on the team's task, ADR-0024 rule 12).</summary>
    Task<IReadOnlyList<WorkingParticipation>> ListTeamMembersAsync(Guid teamId, CancellationToken cancellationToken);

    /// <summary>
    /// Sets or clears <c>taskId</c> on the given participations inside the transaction of <paramref name="unitOfWork"/> (the Tasking change) and publishes
    /// their <c>participation-upserted</c> events there (ADR-0024 rule 12). Terminal participations are skipped.
    /// </summary>
    Task SetTaskAsync(DbContext unitOfWork, IReadOnlyCollection<Guid> participationIds, Guid? taskId, string actor, DateTimeOffset now, CancellationToken cancellationToken);
}

/// <summary>A change to a participation, as observers see it.</summary>
public sealed record ParticipationChange(Guid ParticipationId, Guid IncidentId, string State, bool Ended, Guid? TeamId, Guid? TaskId, Guid? PreviousTeamId = null);

/// <summary>
/// Implemented by modules that react to participation changes in the same transaction (the Tasking module: scanning starts, assignee left, joining a
/// team that works on a task). It returns the <c>taskId</c> the changed participations must carry (ADR-0024 rule 12).
/// </summary>
public interface IParticipationObserver
{
    Task<IReadOnlyDictionary<Guid, Guid?>> OnChangedAsync(DbContext unitOfWork, IReadOnlyList<ParticipationChange> changes, string actor, DateTimeOffset now, CancellationToken cancellationToken);
}
