using Sar.Contracts;

namespace Sar.Telemetry.Core;

/// <summary>A participation as <c>telemetry</c> knows it from <c>sar.operations.participation-upserted.v1</c> (ICD-004 section 2.3). No call to <c>operations</c> is ever needed (ADR-0002 rule 2).</summary>
/// <param name="ParticipationId">Participation id.</param>
/// <param name="IncidentId">The incident the participation belongs to (ICD-001 section 2.3 rule 3).</param>
/// <param name="IsSimulated">True for simulated participations (FR-513).</param>
/// <param name="UserId">Owner of the participation; absent for simulated ones. Used to authorize uploads (ICD-001 section 2.3 rule 1).</param>
/// <param name="State">FR-307 code.</param>
/// <param name="CollectionWindows">All periods in which collection was allowed, ascending (FR-515).</param>
/// <param name="EndedAt">Time of check-out, removal, or block (FR-516).</param>
/// <param name="Version">The aggregate version of the latest event applied (ADR-0015).</param>
public sealed record ParticipationReadModel(
    Guid ParticipationId,
    Guid IncidentId,
    bool IsSimulated,
    Guid? UserId,
    string State,
    IReadOnlyList<CollectionWindow> CollectionWindows,
    DateTimeOffset? EndedAt,
    long Version);

/// <summary>An incident as <c>telemetry</c> knows it from <c>sar.operations.incident-updated.v1</c> (ICD-004 section 2.2).</summary>
/// <param name="IncidentId">Incident id.</param>
/// <param name="Mode"><c>exercise</c> or <c>real</c>.</param>
/// <param name="State">For example <c>open</c>.</param>
/// <param name="Settings">Per-incident telemetry settings (NFR-402, FR-504, FR-511, FR-512).</param>
/// <param name="ClosedAt">Present once the incident is closed (FR-214).</param>
/// <param name="Version">The aggregate version of the latest event applied.</param>
public sealed record IncidentReadModel(Guid IncidentId, string Mode, string State, IncidentTelemetrySettings Settings, DateTimeOffset? ClosedAt, long Version);

/// <summary>Read side of the participation and incident read model.</summary>
public interface ITelemetryReadModel
{
    Task<ParticipationReadModel?> FindParticipationAsync(Guid participationId, CancellationToken cancellationToken);

    Task<IncidentReadModel?> FindIncidentAsync(Guid incidentId, CancellationToken cancellationToken);

    /// <summary>The settings of the incident, or the NFR-402 defaults when its event has not arrived (yet).</summary>
    Task<IncidentTelemetrySettings> GetSettingsAsync(Guid incidentId, CancellationToken cancellationToken);
}
