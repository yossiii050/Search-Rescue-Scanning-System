namespace Sar.Operations.Participation;

/// <summary>
/// The participation state model (FR-307). Sprint 2 supports the states the simulator and the C2 use; the others exist as codes
/// so later sprints add their transitions without changing this table's shape.
/// </summary>
internal static class ParticipationStates
{
    public const string Joined = "joined";
    public const string Scanning = "scanning";
    public const string Paused = "paused";
    public const string CheckedOut = "checked-out";

    // Terminal states (FR-307 AC 3). Removed and rejected are produced by later sprints.
    private static readonly HashSet<string> Terminal = [CheckedOut, "removed", "rejected"];

    /// <summary>The terminal states as an array, for queries (FR-212 AC 1).</summary>
    public static readonly string[] TerminalStates = [.. Terminal];

    // FR-307 AC 1, Sprint 2 subset: joined <-> scanning, scanning <-> paused, any non-terminal -> checked out.
    private static readonly HashSet<(string From, string To)> Allowed =
    [
        (Joined, Scanning),
        (Scanning, Joined),
        (Scanning, Paused),
        (Paused, Scanning),
        (Joined, CheckedOut),
        (Scanning, CheckedOut),
        (Paused, CheckedOut),
    ];

    public static bool IsTerminal(string state) => Terminal.Contains(state);

    /// <summary>Any other transition is rejected (FR-307 AC 2): from a terminal state, to the same state, or not in the table.</summary>
    public static bool CanTransition(string from, string to) => Allowed.Contains((from, to));

    /// <summary>Location collection is allowed while scanning (FR-515; safety tracking is added later).</summary>
    public static bool CollectsLocation(string state) => string.Equals(state, Scanning, StringComparison.Ordinal);
}
