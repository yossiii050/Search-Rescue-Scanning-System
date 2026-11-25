using Sar.Contracts;

namespace Sar.Operations.Incident.Contracts;

/// <summary>What other modules may know about an incident (public interface of the Incident module, ADR-0002 rule 3).</summary>
/// <param name="IncidentId">Incident id.</param>
/// <param name="Mode"><c>exercise</c> or <c>real</c>.</param>
/// <param name="State">For example <c>open</c>.</param>
/// <param name="Settings">The telemetry settings of the incident (NFR-402).</param>
public sealed record IncidentInfo(Guid IncidentId, string Mode, string State, IncidentTelemetrySettings Settings);

/// <summary>Lookup used by other modules of <c>operations</c> (for example Participation checks that an incident is an open Exercise).</summary>
public interface IIncidentDirectory
{
    Task<IncidentInfo?> FindAsync(Guid incidentId, CancellationToken cancellationToken);
}

/// <summary>Result of opening an incident: the new incident, or a rejection with a status and a reason code (ICD-004 section 1.2).</summary>
public sealed record OpenIncidentResult(IncidentSummary? Incident, int Status, string? ReasonCode)
{
    public static OpenIncidentResult Created(IncidentSummary incident) => new(incident, 201, null);

    public static OpenIncidentResult Rejected(int status, string reasonCode) => new(null, status, reasonCode);
}

/// <summary>Use cases of the Incident module that the API exposes.</summary>
public interface IIncidentService
{
    /// <summary>The mode the incident would get when the request names none (deployment default).</summary>
    string DefaultMode { get; }

    Task<OpenIncidentResult> OpenAsync(OpenIncidentRequest request, CancellationToken cancellationToken);

    Task<IncidentSummary?> GetSummaryAsync(Guid incidentId, CancellationToken cancellationToken);
}

/// <summary>Reason codes of the Incident module (ICD-004 section 1.2).</summary>
public static class IncidentReasonCodes
{
    public const string SchemaInvalid = "request.schema-invalid";
    public const string ModeNotAllowed = "incident.mode-not-allowed";
    public const string NotFound = "incident.not-found";
    public const string NotExercise = "incident.not-exercise";
    public const string NotOpen = "incident.not-open";
}
