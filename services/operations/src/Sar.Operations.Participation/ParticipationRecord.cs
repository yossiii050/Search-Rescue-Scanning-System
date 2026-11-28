using Sar.Contracts;

namespace Sar.Operations.Participation;

/// <summary>The participation aggregate as stored (table <c>participation.participations</c>).</summary>
internal sealed class ParticipationRecord
{
    public Guid Id { get; set; }

    public Guid IncidentId { get; set; }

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

    /// <summary>Why the participation ended: <c>checked-out</c> or <c>incident-closed</c> (open catalog, ICD-004 section 2.3).</summary>
    public string? EndReason { get; set; }

    /// <summary>Actor identifier of the creator (OQ-034, ICD-004 section 1.13).</summary>
    public string? CreatedBy { get; set; }

    /// <summary>Who made the latest change (for the 409 explanation, ADR-0015 rule 3).</summary>
    public string ChangedBy { get; set; } = string.Empty;

    /// <summary>ADR-0015: incremented on every change and used as the optimistic concurrency token.</summary>
    public long Version { get; set; }
}
