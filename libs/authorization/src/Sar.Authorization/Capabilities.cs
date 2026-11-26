namespace Sar.Authorization;

/// <summary>
/// The capability catalog (ADR-0013, SRS Appendix A). Initial subset for Sprint 2; Appendix A is the authoritative
/// matrix and later sprints add the rest. Code checks capabilities, never role names.
/// </summary>
public static class Capabilities
{
    /// <summary>Open an incident (FR-201).</summary>
    public const string IncidentsCreate = "incidents.create";

    /// <summary>Change incident settings, including the coverage settings (FR-504, FR-612, NFR-402).</summary>
    public const string IncidentsSettingsEdit = "incidents.settings.edit";

    /// <summary>See the C2 live feed (FR-701).</summary>
    public const string C2View = "c2.view";

    /// <summary>See participants (FR-308, FR-315).</summary>
    public const string ParticipantsView = "participants.view";

    /// <summary>Run and control the simulator (FR-513, FR-514).</summary>
    public const string SimulationManage = "simulation.manage";

    /// <summary>Scan: send location reports from an owned participation (FR-503).</summary>
    public const string ScanOperate = "scan.operate";

    public static IReadOnlyList<string> All { get; } = [IncidentsCreate, IncidentsSettingsEdit, C2View, ParticipantsView, SimulationManage, ScanOperate];
}

/// <summary>Scope qualifier of a grant (SRS Appendix A legend). <c>T</c> (own team) arrives with teams.</summary>
public enum CapabilityScope
{
    /// <summary>Granted everywhere.</summary>
    Unrestricted = 0,

    /// <summary><c>E</c>: granted only in Exercise-mode incidents.</summary>
    Exercise = 1,
}

/// <summary>One capability of a bundle with its scope.</summary>
public sealed class CapabilityGrant
{
    public string Capability { get; set; } = string.Empty;

    public CapabilityScope Scope { get; set; } = CapabilityScope.Unrestricted;
}

/// <summary>What an action is about: the mode of the incident (<c>exercise</c> or <c>real</c>), when known.</summary>
public readonly record struct IncidentScope(string? Mode)
{
    public static IncidentScope None { get; } = new(null);

    public static IncidentScope Of(string? mode) => new(mode);

    public bool IsExercise => string.Equals(Mode, "exercise", StringComparison.Ordinal);
}
