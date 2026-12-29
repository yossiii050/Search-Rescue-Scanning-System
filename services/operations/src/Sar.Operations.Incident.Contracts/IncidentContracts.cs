using System.Text.Json;
using Sar.Contracts;

namespace Sar.Operations.Incident.Contracts;

/// <summary>What other modules may know about an incident (public interface of the Incident module, ADR-0002 rule 3).</summary>
/// <param name="IncidentId">Incident id.</param>
/// <param name="Mode"><c>exercise</c> or <c>real</c>.</param>
/// <param name="State">For example <c>open</c>.</param>
/// <param name="Settings">The telemetry settings of the incident (NFR-402).</param>
/// <param name="SearchEnded">The search was ended (<c>subStatus = demobilizing</c>, FR-211): new joins are rejected.</param>
/// <param name="SweepWidthM">The incident's current default sweep width (coverage settings, FR-612), the default of a new task (FR-401 AC 2).</param>
/// <param name="ReferenceLat">Latitude of the search-area center (the primary reference point).</param>
/// <param name="ReferenceLon">Longitude of the search-area center.</param>
/// <param name="SearchRadiusM">Radius of the circular search area (FR-401 AC 3: a task beyond it is flagged).</param>
public sealed record IncidentInfo(
    Guid IncidentId,
    string Mode,
    string State,
    IncidentTelemetrySettings Settings,
    bool SearchEnded = false,
    double SweepWidthM = 20,
    double ReferenceLat = 0,
    double ReferenceLon = 0,
    double SearchRadiusM = 0,
    bool Disconnected = false);

/// <summary>Lookup used by other modules of <c>operations</c> (for example Participation checks that an incident is an open Exercise).</summary>
public interface IIncidentDirectory
{
    Task<IncidentInfo?> FindAsync(Guid incidentId, CancellationToken cancellationToken);

    /// <summary>The incident a reference point belongs to (the capability scope of a reference point command is its incident's mode).</summary>
    Task<IncidentInfo?> FindByReferencePointAsync(Guid referencePointId, CancellationToken cancellationToken);
}

/// <summary>Result of opening an incident: the new incident, or a rejection with a status and a reason code (ICD-004 section 1.2).</summary>
public sealed record OpenIncidentResult(IncidentSummary? Incident, int Status, string? ReasonCode, SettingsOutOfRangeData? OutOfRange = null, CatalogUnknownCodeData? UnknownCode = null)
{
    public static OpenIncidentResult Created(IncidentSummary incident) => new(incident, 201, null, null);

    public static OpenIncidentResult Rejected(int status, string reasonCode) => new(null, status, reasonCode, null);

    public static OpenIncidentResult Rejected(int status, string reasonCode, CatalogUnknownCodeData unknownCode) => new(null, status, reasonCode, null, unknownCode);

    public static OpenIncidentResult SettingOutOfRange(string field) =>
        new(null, 422, IncidentReasonCodes.SettingsOutOfRange, new SettingsOutOfRangeData { Field = field });
}

/// <summary>
/// Result of changing coverage settings: the updated incident, or a rejection with a status and a reason code
/// (ICD-004 section 1.6). <see cref="Conflict"/> accompanies <c>409</c>, <see cref="OutOfRange"/> accompanies <c>422 settings.out-of-range</c>.
/// </summary>
public sealed record ChangeCoverageSettingsResult(
    IncidentSummary? Incident,
    int Status,
    string? ReasonCode,
    VersionConflictData? Conflict,
    SettingsOutOfRangeData? OutOfRange)
{
    public static ChangeCoverageSettingsResult Ok(IncidentSummary incident) => new(incident, 200, null, null, null);

    public static ChangeCoverageSettingsResult Rejected(int status, string reasonCode) => new(null, status, reasonCode, null, null);

    public static ChangeCoverageSettingsResult VersionConflict(VersionConflictData conflict) =>
        new(null, 409, IncidentReasonCodes.VersionConflict, conflict, null);

    public static ChangeCoverageSettingsResult SettingOutOfRange(string field) =>
        new(null, 422, IncidentReasonCodes.SettingsOutOfRange, null, new SettingsOutOfRangeData { Field = field });
}

/// <summary>Outcome of a change to an incident: the updated incident, or a rejection (ICD-004 sections 1.8, 1.13).</summary>
public sealed record IncidentChangeResult(
    IncidentSummary? Incident,
    int Status,
    string? ReasonCode,
    VersionConflictData? Conflict = null,
    CatalogUnknownCodeData? UnknownCode = null,
    AccountabilityNotEmptyData? Accountability = null)
{
    public static IncidentChangeResult Ok(IncidentSummary incident) => new(incident, 200, null);

    public static IncidentChangeResult Rejected(int status, string reasonCode) => new(null, status, reasonCode);

    public static IncidentChangeResult VersionConflict(VersionConflictData conflict) => new(null, 409, IncidentReasonCodes.VersionConflict, conflict);

    public static IncidentChangeResult NotAccounted(AccountabilityNotEmptyData data) =>
        new(null, 409, IncidentReasonCodes.AccountabilityNotEmpty, null, null, data);

    public static IncidentChangeResult CodeUnknown(string field, string value) =>
        new(null, 422, IncidentReasonCodes.CatalogUnknownCode, null, new CatalogUnknownCodeData { Field = field, Value = value });
}

/// <summary>Outcome of a reference point command (ICD-004 section 1.9).</summary>
public sealed record ReferencePointResult(
    ReferencePoint? Point,
    int Status,
    string? ReasonCode,
    VersionConflictData? Conflict = null,
    CatalogUnknownCodeData? UnknownCode = null)
{
    public static ReferencePointResult Ok(ReferencePoint point, int status = 200) => new(point, status, null);

    public static ReferencePointResult Rejected(int status, string reasonCode) => new(null, status, reasonCode);

    public static ReferencePointResult VersionConflict(VersionConflictData conflict) => new(null, 409, IncidentReasonCodes.VersionConflict, conflict);

    public static ReferencePointResult CodeUnknown(string field, string value) =>
        new(null, 422, IncidentReasonCodes.CatalogUnknownCode, null, new CatalogUnknownCodeData { Field = field, Value = value });
}

/// <summary>A page of the incident list; items carry <c>activeParticipantCount = 0</c> until the API fills it from the Participation module.</summary>
public sealed record IncidentListResult(IReadOnlyList<IncidentListItem> Items, string? NextCursor);

/// <summary>Use cases of the Incident module that the API exposes.</summary>
public interface IIncidentService
{
    /// <summary>The mode the incident would get when the request names none (deployment default).</summary>
    string DefaultMode { get; }

    Task<OpenIncidentResult> OpenAsync(OpenIncidentRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>The catalogs and search-area limits (ICD-004 section 1.8); <c>logEntryTypes</c> is empty here and filled by the API from the Event Log catalog.</summary>
    Catalogs GetCatalogs();

    /// <summary>The incident list, newest <c>openedAt</c> first (FR-216). <paramref name="state"/> is <c>open</c>, <c>closed</c>, or <see langword="null"/> for both; null result: the cursor is invalid.</summary>
    Task<IncidentListResult?> ListAsync(string? state, string? cursor, int limit, CancellationToken cancellationToken);

    /// <summary>One incident as a list item (FR-216 AC 2; the lookup of <c>realtime-gateway</c>).</summary>
    Task<IncidentListItem?> GetAsync(Guid incidentId, CancellationToken cancellationToken);

    /// <summary>Edits name, type, sensitivity (FR-204); the mode is never editable (FR-202 AC 2).</summary>
    Task<IncidentChangeResult> EditAsync(Guid incidentId, EditIncidentRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>Ends the search (FR-211, subset): <c>subStatus = demobilizing</c>, new joins are rejected.</summary>
    Task<IncidentChangeResult> EndSearchAsync(Guid incidentId, EndSearchRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>Cuts field access to the incident (FR-1008): new joins are refused and participants are told. It cannot be undone.</summary>
    Task<IncidentChangeResult> DisconnectAsync(Guid incidentId, DisconnectIncidentRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>Closes the incident (FR-213, FR-214); <paramref name="request"/> may carry an override that the API has already authorized.</summary>
    Task<IncidentChangeResult> CloseAsync(Guid incidentId, CloseIncidentRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>The reference points of an incident (FR-205; the operations snapshot).</summary>
    Task<IReadOnlyList<ReferencePoint>> GetReferencePointsAsync(Guid incidentId, CancellationToken cancellationToken);

    /// <summary>Adds a reference point; it is never primary (FR-206). A repeated request id returns the original.</summary>
    Task<ReferencePointResult> AddReferencePointAsync(Guid incidentId, CreateReferencePointRequest request, string actor, CancellationToken cancellationToken);

    /// <summary>
    /// Edits or moves a reference point (FR-206). <paramref name="body"/> is the raw request: a field set to <c>null</c> clears an optional field,
    /// which a generated record cannot tell from an absent one. Moving the primary moves the search-area center (FR-206 AC 2).
    /// </summary>
    Task<ReferencePointResult> EditReferencePointAsync(Guid referencePointId, JsonElement body, string actor, CancellationToken cancellationToken);

    /// <summary>Changes the search-area radius (FR-207).</summary>
    Task<IncidentChangeResult> ChangeSearchAreaAsync(Guid incidentId, ChangeSearchAreaRequest request, string actor, CancellationToken cancellationToken);

    Task<IncidentSummary?> GetSummaryAsync(Guid incidentId, CancellationToken cancellationToken);

    /// <summary>Changes the coverage settings of an incident (FR-612, ICD-004 section 1.6).</summary>
    Task<ChangeCoverageSettingsResult> ChangeCoverageSettingsAsync(Guid incidentId, ChangeCoverageSettingsRequest request, string changedBy, CancellationToken cancellationToken);
}

/// <summary>Reason codes of the Incident module (ICD-004 section 1.2).</summary>
public static class IncidentReasonCodes
{
    public const string SchemaInvalid = "request.schema-invalid";
    public const string ModeNotAllowed = "incident.mode-not-allowed";
    public const string NotFound = "incident.not-found";
    public const string NotExercise = "incident.not-exercise";
    public const string NotOpen = "incident.not-open";
    public const string SettingsOutOfRange = "settings.out-of-range";
    public const string VersionConflict = "concurrency.version-conflict";
    public const string CatalogUnknownCode = "catalog.unknown-code";
    public const string AccountabilityNotEmpty = "incident.accountability-not-empty";
    public const string AlreadyDemobilizing = "incident.already-demobilizing";
    public const string AlreadyDisconnected = "incident.already-disconnected";

    /// <summary>A field action on an incident whose field access was cut (FR-1008).</summary>
    public const string Disconnected = "incident.disconnected";
    public const string SearchAreaOutOfRange = "search-area.out-of-range";
    public const string SearchAreaShapeNotSupported = "search-area.shape-not-supported";
}

/// <summary>
/// Implemented by modules that act when the search ends, in the same transaction (FR-211 AC 1: the Tasking module closes or suspends every task).
/// </summary>
public interface IIncidentEndSearchHook
{
    Task OnSearchEndedAsync(Microsoft.EntityFrameworkCore.DbContext unitOfWork, Guid incidentId, string actor, DateTimeOffset now, CancellationToken cancellationToken);
}

/// <summary>
/// Implemented by modules that act when an incident closes, in the same transaction (ADR-0025 rule 3: the Alerts module resolves every open alert with cause <c>incident-closed</c>).
/// </summary>
public interface IIncidentCloseHook
{
    Task OnClosedAsync(Microsoft.EntityFrameworkCore.DbContext unitOfWork, Guid incidentId, string actor, DateTimeOffset now, CancellationToken cancellationToken);
}

/// <summary>
/// Implemented by modules that act when field access is cut, in the same transaction (FR-1008: the Alerts module queues <c>incident-disconnect</c> for every participant).
/// </summary>
public interface IIncidentDisconnectHook
{
    Task OnDisconnectedAsync(Microsoft.EntityFrameworkCore.DbContext unitOfWork, Guid incidentId, string actor, DateTimeOffset now, CancellationToken cancellationToken);
}
