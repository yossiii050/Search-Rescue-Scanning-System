using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Sar.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.SubjectVault.Infrastructure;

/// <summary>
/// Keeps the read model of incidents and subjects from <c>sar.operations.*</c> (ADR-0022 rule 4). The events are self-contained with a <c>version</c>
/// (ICD-004 section 2.1): the highest version per aggregate wins, so redelivery and reordering cannot corrupt the model, and no event id needs storing.
/// Nothing but ids, the mode, the state, and versions is kept: a subject's data is never stored here.
/// </summary>
internal sealed partial class OperationsProjector(VaultDbContext db, ILogger<OperationsProjector> logger)
{
    public const string IncidentUpdated = "sar.operations.incident-updated.v1";
    public const string SubjectUpserted = "sar.operations.subject-upserted.v1";

    public async ValueTask ProjectAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(envelope);
        switch (envelope.Type)
        {
            case IncidentUpdated when TryRead<IncidentUpdatedData>(envelope) is { } incident:
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    INSERT INTO incidents (incident_id, mode, state, closed_at, version)
                    VALUES ({incident.Incident.IncidentId}, {incident.Incident.Mode}, {incident.Incident.State}, {incident.ClosedAt}, {incident.Incident.Version})
                    ON CONFLICT (incident_id) DO UPDATE SET mode = EXCLUDED.mode, state = EXCLUDED.state, closed_at = EXCLUDED.closed_at, version = EXCLUDED.version
                    WHERE incidents.version < EXCLUDED.version
                    """, cancellationToken).ConfigureAwait(false);
                break;
            case SubjectUpserted when TryRead<Subject>(envelope) is { } subject:
                await db.Database.ExecuteSqlInterpolatedAsync($"""
                    INSERT INTO subjects (subject_id, incident_id, version) VALUES ({subject.SubjectId}, {subject.IncidentId}, {subject.Version})
                    ON CONFLICT (subject_id) DO UPDATE SET version = EXCLUDED.version WHERE subjects.version < EXCLUDED.version
                    """, cancellationToken).ConfigureAwait(false);
                break;
            default:
                LogIgnored(envelope.Type, envelope.Id);
                break;
        }
    }

    private T? TryRead<T>(EventEnvelope envelope)
        where T : class
    {
        try
        {
            return JsonSerializer.Deserialize<T>(envelope.Data.GetRawText(), ContractJson.Options);
        }
        catch (JsonException)
        {
            LogUnreadable(envelope.Type, envelope.Id); // a payload that can never be read: dropping it is the only option
            return null;
        }
    }

    [LoggerMessage(Level = LogLevel.Debug, Message = "Event {EventType} {EventId} is not used by subject-vault")]
    private partial void LogIgnored(string eventType, Guid eventId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Event {EventType} {EventId} has an unreadable payload and is dropped")]
    private partial void LogUnreadable(string eventType, Guid eventId);
}
