using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Telemetry.Core;

namespace Sar.Telemetry.Infrastructure;

/// <summary>
/// The priority channel (ICD-001 section 3): the event, its <c>priority-event-received</c> outbox event, and the state it changes are
/// committed in one transaction before the caller answers <c>202</c> (NFR-802); a restart between persisting and publishing loses nothing
/// because the relay publishes from the outbox. A repeated event id returns the original response (NFR-303).
/// </summary>
internal sealed class PriorityIngestion(TelemetryDbContext db, IOptions<IngestionOptions> options, TimeProvider time) : IPriorityIngestion
{
    public const string BatteryCritical = "battery-critical";
    public const string Received = "received";

    public async Task<PriorityEventResult> IngestAsync(PriorityEventInput input, ParticipationReadModel participation, IncidentTelemetrySettings settings, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(input);
        ArgumentNullException.ThrowIfNull(participation);
        ArgumentNullException.ThrowIfNull(settings);

        if (await FindAsync(input.EventId, participation.ParticipationId, cancellationToken).ConfigureAwait(false) is { } original)
        {
            return original;
        }

        // A concurrent request may store the same event id, or create the participant state row, first: look again and retry (the retry sees them).
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                return await IngestOnceAsync(input, participation, cancellationToken).ConfigureAwait(false);
            }
            catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } && attempt < 3)
            {
                db.ChangeTracker.Clear();
                if (await FindAsync(input.EventId, participation.ParticipationId, cancellationToken).ConfigureAwait(false) is { } stored)
                {
                    return stored;
                }
            }
        }
    }

    private async Task<PriorityEventResult?> FindAsync(Guid eventId, Guid participationId, CancellationToken cancellationToken)
    {
        var stored = await db.PriorityEvents.AsNoTracking().SingleOrDefaultAsync(e => e.EventId == eventId, cancellationToken).ConfigureAwait(false);
        if (stored is null)
        {
            return null;
        }

        // Another participation's response is never returned (the same rule as for batch ids).
        return stored.ParticipationId == participationId
            ? new PriorityEventResult { EventId = stored.EventId, ReceivedAt = stored.ReceivedAt, Status = Received }
            : throw new EventIdConflictException(eventId);
    }

    private async Task<PriorityEventResult> IngestOnceAsync(PriorityEventInput input, ParticipationReadModel participation, CancellationToken cancellationToken)
    {
        var receivedAt = Truncate(time.GetUtcNow());
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);

        // The same lock order as the batch ingestion: the state row first, then the stream sequence.
        var state = await db.ParticipantStates
            .FromSql($"SELECT * FROM participant_state WHERE participation_id = {participation.ParticipationId} FOR UPDATE")
            .SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (state is null)
        {
            state = new ParticipantStateRow { ParticipationId = participation.ParticipationId, IncidentId = participation.IncidentId, CommStatus = CommStatus.Ok };
            db.ParticipantStates.Add(state);
        }

        db.PriorityEvents.Add(new PriorityEventRow
        {
            EventId = input.EventId,
            ParticipationId = participation.ParticipationId,
            IncidentId = participation.IncidentId,
            Type = input.Type,
            DeviceTime = input.DeviceTime,
            ReceivedAt = receivedAt,
            BodyJson = JsonSerializer.Serialize(input, ContractJson.Options),
        });
        db.AddToOutbox(
            TelemetryEvents.Envelope(
                TelemetryEvents.PriorityEventReceivedType,
                participation.IncidentId,
                null,
                receivedAt,
                new PriorityEventReceivedData
                {
                    EventId = input.EventId,
                    ParticipationId = participation.ParticipationId,
                    SourceId = input.SourceId,
                    SourceType = input.SourceType,
                    DeviceTime = input.DeviceTime,
                    Position = input.Position,
                    BatteryPct = input.BatteryPct,
                    Type = input.Type,
                    Payload = input.Payload,
                    ReceivedAt = receivedAt,
                }),
            time);

        // A priority event is data: the device is alive (FR-511 AC 4). A Battery critical event arms the probably-battery-depleted
        // classification of the silence that follows (FR-511 AC 3).
        state.LastDataReceivedAt = receivedAt;
        if (string.Equals(input.Type, BatteryCritical, StringComparison.Ordinal))
        {
            state.BatteryCriticalActive = true;
            // A device clock far ahead must not keep the state armed after it is corrected: nothing later than the skew tolerance is kept.
            var latestAllowed = receivedAt + options.Value.ClockSkewThreshold;
            var raisedOnDevice = Truncate(input.DeviceTime > latestAllowed ? latestAllowed : input.DeviceTime);
            if (state.BatteryCriticalDeviceTime is not { } known || raisedOnDevice > known)
            {
                state.BatteryCriticalDeviceTime = raisedOnDevice;
            }
        }

        if (!string.Equals(state.CommStatus, CommStatus.Ok, StringComparison.Ordinal))
        {
            var previous = state.CommStatus;
            state.CommStatus = CommStatus.Ok;
            var seq = await TelemetrySequence.NextAsync(db, participation.IncidentId, cancellationToken).ConfigureAwait(false);
            db.AddToOutbox(TelemetryEvents.CommStatusChanged(participation.IncidentId, participation.ParticipationId, CommStatus.Ok, previous, receivedAt, seq, receivedAt), time);
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        return new PriorityEventResult { EventId = input.EventId, ReceivedAt = receivedAt, Status = Received };
    }

    private static DateTimeOffset Truncate(DateTimeOffset value) =>
        new(value.UtcTicks - (value.UtcTicks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
}
