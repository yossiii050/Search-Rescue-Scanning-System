namespace Sar.Operations.Tasking;

/// <summary>The task aggregate as stored (table <c>tasking.tasks</c>, ADR-0024 rule 1).</summary>
internal sealed class TaskRecord
{
    public Guid Id { get; set; }

    public Guid IncidentId { get; set; }

    /// <summary>Client idempotency key of the creation request.</summary>
    public Guid RequestId { get; set; }

    public string Name { get; set; } = string.Empty;

    public string Type { get; set; } = string.Empty;

    /// <summary>The GeoJSON geometry as sent (Polygon, LineString, Point), or null.</summary>
    public string? GeometryJson { get; set; }

    public double SweepWidthM { get; set; }

    public string? Instructions { get; set; }

    /// <summary>FR-407 state code; derived from the assignments after each change, except the explicit close and suspend (ADR-0024 rule 11).</summary>
    public string State { get; set; } = string.Empty;

    public bool ExtendsBeyondSearchArea { get; set; }

    /// <summary>A searcher working on the task has been scanning since an assignment was accepted; sticky until no accepted assignment remains (ADR-0024 rule 11).</summary>
    public bool InProgress { get; set; }

    public string? QueueReason { get; set; }

    public DateTimeOffset? QueueSince { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    public string CreatedBy { get; set; } = string.Empty;

    public DateTimeOffset? ClosedAt { get; set; }

    public DateTimeOffset? SuspendedAt { get; set; }

    public string? SuspendReason { get; set; }

    public string ChangedBy { get; set; } = string.Empty;

    public DateTimeOffset ChangedAt { get; set; }

    public long Version { get; set; }
}

/// <summary>An assignment inside the task aggregate (table <c>tasking.assignments</c>, ADR-0024 rule 10).</summary>
internal sealed class AssignmentRecord
{
    public Guid Id { get; set; }

    public Guid TaskId { get; set; }

    public Guid IncidentId { get; set; }

    /// <summary><c>team</c> or <c>participation</c>.</summary>
    public string AssigneeKind { get; set; } = string.Empty;

    public Guid AssigneeId { get; set; }

    /// <summary><c>waiting</c>, <c>offered</c>, <c>accepted</c>, <c>rejected</c>, <c>reported</c>, <c>ended</c>.</summary>
    public string State { get; set; } = string.Empty;

    public DateTimeOffset AssignedAt { get; set; }

    public string AssignedBy { get; set; } = string.Empty;

    public DateTimeOffset? RespondedAt { get; set; }

    public string? RejectReason { get; set; }

    public string? OutcomeCode { get; set; }

    public string? OutcomeReason { get; set; }

    public double? OutcomeCoveredPct { get; set; }

    public DateTimeOffset? OutcomeReportedAt { get; set; }

    public DateTimeOffset? EndedAt { get; set; }

    public string? EndReason { get; set; }
}

/// <summary>The latest coverage % of a task from <c>sar.coverage.updated.v1</c> (ADR-0024 rule 14); the only coverage data this module keeps.</summary>
internal sealed class TaskCoverageRow
{
    public Guid TaskId { get; set; }

    public Guid IncidentId { get; set; }

    public double CoveredPct { get; set; }

    /// <summary>Coverage-stream sequence of the event this value came from; an older event never overwrites a newer one.</summary>
    public long Seq { get; set; }
}

/// <summary>Assignment states (ICD-004 section 1.17).</summary>
internal static class AssignmentStates
{
    public const string Waiting = "waiting";
    public const string Offered = "offered";
    public const string Accepted = "accepted";
    public const string Rejected = "rejected";
    public const string Reported = "reported";
    public const string Ended = "ended";

    public static bool IsActive(string state) => state is Waiting or Offered or Accepted;
}
