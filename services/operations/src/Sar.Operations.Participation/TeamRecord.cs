namespace Sar.Operations.Participation;

/// <summary>The team aggregate as stored (table <c>participation.teams</c>, ADR-0024 rules 1, 2).</summary>
internal sealed class TeamRecord
{
    public Guid Id { get; set; }

    public Guid IncidentId { get; set; }

    /// <summary>Client idempotency key of the creation request.</summary>
    public Guid RequestId { get; set; }

    public string Name { get; set; } = string.Empty;

    /// <summary>Upper-case invariant name, unique per incident (ICD-004 section 1.15).</summary>
    public string NameKey { get; set; } = string.Empty;

    public Guid? LeaderParticipationId { get; set; }

    public string SupervisionMode { get; set; } = TeamModes.TeamLeader;

    public DateTimeOffset? LeaderMissingSince { get; set; }

    /// <summary>Not stored: why the leader went missing in this unit of work (<c>checked-out</c>, <c>released</c>, <c>removed</c>, <c>moved</c>), for the Warning alert.</summary>
    [System.ComponentModel.DataAnnotations.Schema.NotMapped]
    public string? LeaderMissingCause { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    public string ChangedBy { get; set; } = string.Empty;

    public DateTimeOffset ChangedAt { get; set; }

    public long Version { get; set; }
}

/// <summary>A pending invitation (table <c>participation.team_invitations</c>); answered or withdrawn invitations are deleted.</summary>
internal sealed class TeamInvitationRecord
{
    public Guid Id { get; set; }

    public Guid TeamId { get; set; }

    public Guid IncidentId { get; set; }

    public Guid ParticipationId { get; set; }

    public string InvitedBy { get; set; } = string.Empty;

    /// <summary>The inviting participation when a Team Leader invited; only that one is told of a decline (ICD-004 section 1.20).</summary>
    public Guid? InvitedByParticipationId { get; set; }

    public DateTimeOffset InvitedAt { get; set; }
}

/// <summary>Supervision modes of a team (FR-314 AC 3).</summary>
internal static class TeamModes
{
    public const string TeamLeader = "team-leader";
    public const string C2 = "c2";
}
