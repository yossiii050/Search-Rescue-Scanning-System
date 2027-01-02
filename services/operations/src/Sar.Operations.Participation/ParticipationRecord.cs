using Sar.Contracts;

namespace Sar.Operations.Participation;

/// <summary>The participation aggregate as stored (table <c>participation.participations</c>).</summary>
internal sealed class ParticipationRecord
{
    public Guid Id { get; set; }

    public Guid IncidentId { get; set; }

    /// <summary>The owning human user; null for simulated participations (ICD-004 section 1.21).</summary>
    public Guid? UserId { get; set; }

    /// <summary>Acceptance time of the data notice for human participation; internal record only (FR-303).</summary>
    public DateTimeOffset? DataNoticeAcceptedAt { get; set; }

    /// <summary>Client idempotency key of the creation request (ICD-004 section 1.3).</summary>
    public Guid RequestId { get; set; }

    public string DisplayName { get; set; } = string.Empty;

    public string State { get; set; } = string.Empty;

    public DateTimeOffset StateChangedAt { get; set; }

    public string TrustLevel { get; set; } = string.Empty;

    public bool IsSimulated { get; set; }

    /// <summary>All periods in which location collection was allowed, ascending; an open window has no <c>To</c> (FR-515).</summary>
    public List<CollectionWindow> CollectionWindows { get; set; } = [];

    /// <summary>Check-out time (FR-516): reports after it are rejected.</summary>
    public DateTimeOffset? EndedAt { get; set; }

    /// <summary>Why the participation ended: <c>checked-out</c>, <c>incident-closed</c>, <c>released</c>, <c>removed</c>, <c>rejected</c> (open catalog, ICD-004 section 2.3).</summary>
    public string? EndReason { get; set; }

    /// <summary>Actor identifier of the creator (OQ-034, ICD-004 section 1.13).</summary>
    public string? CreatedBy { get; set; }

    /// <summary>Qualification codes (ICD-004 section 1.3); empty when none.</summary>
    public List<string> Qualifications { get; set; } = [];

    /// <summary>Incident appointments (ADR-0025 rule 19): only the Incident Commander appointment; empty when none.</summary>
    public List<string> Appointments { get; set; } = [];

    /// <summary>Not stored: the battery level at join when it is below the incident's low-battery setting, for the <c>low-battery-at-join</c> Warning of this unit of work.</summary>
    [System.ComponentModel.DataAnnotations.Schema.NotMapped]
    public double? LowBatteryAtJoinPct { get; set; }

    /// <summary>The team the participation belongs to (ADR-0024 rule 2).</summary>
    public Guid? TeamId { get; set; }

    /// <summary>The task the participation currently works on (ADR-0024 rule 12).</summary>
    public Guid? TaskId { get; set; }

    /// <summary>Accounted-for marking of a removed participation (FR-212 AC 2); the note stays here and in the log.</summary>
    public string? AccountedForNote { get; set; }

    public string? AccountedForBy { get; set; }

    public DateTimeOffset? AccountedForAt { get; set; }

    /// <summary>
    /// Set when a blocked participant who was not removed is marked: the identity version of the block the mark answers. Any later change of the
    /// user (an unblock above all) brings the entry back to the accountability list, so that a returned searcher is never hidden (FR-113 AC 4).
    /// </summary>
    public long? AccountedForUserVersion { get; set; }

    /// <summary>Who made the latest change (for the 409 explanation, ADR-0015 rule 3).</summary>
    public string ChangedBy { get; set; } = string.Empty;

    /// <summary>ADR-0015: incremented on every change and used as the optimistic concurrency token.</summary>
    public long Version { get; set; }
}
