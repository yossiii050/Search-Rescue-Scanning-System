using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Telemetry.Core;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Telemetry.Infrastructure;

/// <summary>
/// Projects <c>sar.operations.*</c> events into the read model. The events are self-contained (ICD-004 section 2.1): the event with the
/// highest <c>version</c> per aggregate wins, so duplicates, redeliveries, and out-of-order events cannot corrupt the model. The event
/// id is recorded in the same transaction (idempotency by id, ADR-0003 rule 3).
/// </summary>
internal sealed partial class OperationsProjector(TelemetryDbContext db, TimeProvider time, ILogger<OperationsProjector> logger)
{
    public const string IncidentUpdated = "sar.operations.incident-updated.v1";
    public const string ParticipationUpserted = "sar.operations.participation-upserted.v1";

    public async ValueTask ProjectAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(envelope);

        // Only reading the payload can make an event permanently unusable; a failure while applying it (the database) is retried by redelivery.
        switch (envelope.Type)
        {
            case IncidentUpdated:
                if (TryRead<IncidentUpdatedData>(envelope) is { } incident)
                {
                    await ApplyAsync(envelope, incident, cancellationToken).ConfigureAwait(false);
                }

                break;
            case ParticipationUpserted:
                if (TryRead<ParticipationUpsertedData>(envelope) is { } participation)
                {
                    await ApplyAsync(envelope, participation, cancellationToken).ConfigureAwait(false);
                }

                break;
            default:
                LogUnknown(envelope.Type, envelope.Id); // an event type of a later version: nothing to do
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
        catch (JsonException error)
        {
            // A payload that cannot be read can never be applied: skip (acknowledge) it instead of redelivering it forever.
            LogUnreadable(error, envelope.Type, envelope.Id);
            return null;
        }
    }

    private async Task ApplyAsync(EventEnvelope envelope, IncidentUpdatedData? data, CancellationToken cancellationToken)
    {
        if (data is null)
        {
            return;
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        if (!await MarkProcessedAsync(envelope.Id, cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        var id = data.Incident.IncidentId;
        var row = await db.Incidents.SingleOrDefaultAsync(i => i.Id == id, cancellationToken).ConfigureAwait(false);
        if (row is null)
        {
            row = new IncidentRow { Id = id };
            db.Incidents.Add(row);
        }
        else if (row.Version >= data.Incident.Version)
        {
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            return; // older or equal version: ignore
        }

        row.Mode = data.Incident.Mode;
        row.State = data.Incident.State;
        row.Settings = data.Settings;
        row.ClosedAt = data.ClosedAt;
        row.Version = data.Incident.Version;
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    private async Task ApplyAsync(EventEnvelope envelope, ParticipationUpsertedData? data, CancellationToken cancellationToken)
    {
        if (data is null)
        {
            return;
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        if (!await MarkProcessedAsync(envelope.Id, cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        var row = await db.Participations.SingleOrDefaultAsync(p => p.Id == data.ParticipationId, cancellationToken).ConfigureAwait(false);
        if (row is null)
        {
            row = new ParticipationRow { Id = data.ParticipationId };
            db.Participations.Add(row);
        }
        else if (row.Version >= data.Version)
        {
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            return;
        }

        row.IncidentId = envelope.IncidentId;
        row.IsSimulated = data.IsSimulated;
        row.UserId = data.UserId;
        row.State = data.State;
        row.CollectionWindows = [.. data.CollectionWindows];
        row.EndedAt = data.EndedAt;
        row.Version = data.Version;
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Records the event id; false when it was recorded before (a duplicate delivery).</summary>
    private async Task<bool> MarkProcessedAsync(Guid eventId, CancellationToken cancellationToken)
    {
        var inserted = await db.Database.ExecuteSqlInterpolatedAsync(
            $"INSERT INTO processed_events (event_id, processed_at) VALUES ({eventId}, {time.GetUtcNow()}) ON CONFLICT (event_id) DO NOTHING",
            cancellationToken).ConfigureAwait(false);
        return inserted == 1;
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Ignored event {EventId} of unknown type {EventType}")]
    private partial void LogUnknown(string eventType, Guid eventId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Skipped event {EventId} of type {EventType}: its data cannot be read")]
    private partial void LogUnreadable(Exception error, string eventType, Guid eventId);
}
