namespace Sar.Operations.Participation;

/// <summary>The participation state model (FR-307, ICD-004 section 1.5).</summary>
internal static class ParticipationStates
{
    public const string PendingApproval = "pending-approval";
    public const string AwaitingTeam = "awaiting-team";
    public const string Joined = "joined";
    public const string Scanning = "scanning";
    public const string Paused = "paused";
    public const string CheckedOut = "checked-out";
    public const string Removed = "removed";
    public const string Rejected = "rejected";

    // Terminal states (FR-307 AC 3).
    private static readonly HashSet<string> Terminal = [CheckedOut, Removed, Rejected];

    /// <summary>The terminal states as an array, for queries (FR-212 AC 1).</summary>
    public static readonly string[] TerminalStates = [.. Terminal];

    /// <summary>The <c>endReason</c> of a participation that a block ended (ICD-004 section 2.3).</summary>
    public const string BlockedEndReason = "blocked";

    // FR-307 AC 1: Pending approval -> Awaiting team / Joined / Rejected; Awaiting team -> Joined; Joined <-> Scanning; Scanning <-> Paused;
    // any non-terminal state -> Checked out or Removed.
    private static readonly HashSet<(string From, string To)> Allowed =
    [
        (PendingApproval, AwaitingTeam),
        (PendingApproval, Joined),
        (PendingApproval, Rejected),
        (AwaitingTeam, Joined),
        (Joined, Scanning),
        (Scanning, Joined),
        (Scanning, Paused),
        (Paused, Scanning),
        (PendingApproval, CheckedOut),
        (AwaitingTeam, CheckedOut),
        (Joined, CheckedOut),
        (Scanning, CheckedOut),
        (Paused, CheckedOut),
        (PendingApproval, Removed),
        (AwaitingTeam, Removed),
        (Joined, Removed),
        (Scanning, Removed),
        (Paused, Removed),
    ];

    public static bool IsTerminal(string state) => Terminal.Contains(state);

    /// <summary>Any other transition is rejected (FR-307 AC 2): from a terminal state, to the same state, or not in the table.</summary>
    public static bool CanTransition(string from, string to) => Allowed.Contains((from, to));

    /// <summary>Every transition of the table, for the table test (FR-307 AC 1).</summary>
    public static IReadOnlyCollection<(string From, string To)> AllowedTransitions => Allowed;

    /// <summary>Every state code, for the table test.</summary>
    public static readonly string[] All = [PendingApproval, AwaitingTeam, Joined, Scanning, Paused, CheckedOut, Removed, Rejected];

    /// <summary>Location collection is allowed while scanning (FR-515; safety tracking: SafetyTracking).</summary>
    public static bool CollectsLocation(string state) => string.Equals(state, Scanning, StringComparison.Ordinal);
}
