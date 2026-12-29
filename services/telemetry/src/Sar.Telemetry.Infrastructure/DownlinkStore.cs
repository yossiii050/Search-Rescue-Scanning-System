using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Telemetry.Core;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Telemetry.Infrastructure;

/// <summary>
/// Serves the replicated downlink queues (ICD-001 section 4.3, ADR-0005 rule 5). Only the contiguous prefix after the client's position is
/// served, so a message that has not replicated yet never makes the client skip over a gap (ICD-004 section 2.13).
/// </summary>
internal sealed class DownlinkStore(TelemetryDbContext db, TimeProvider time) : IDownlinkStore
{
    /// <summary>The most messages of one response; the client pulls again after acknowledging.</summary>
    public const int PageSize = 200;

    public async Task<IReadOnlyList<DownlinkMessage>> PendingAsync(Guid participationId, long? afterSeq, CancellationToken cancellationToken)
    {
        var after = afterSeq ?? await AcknowledgedAsync(participationId, cancellationToken).ConfigureAwait(false);
        if (await db.Participations.AsNoTracking().AnyAsync(p => p.Id == participationId && p.State == "removed", cancellationToken).ConfigureAwait(false))
        {
            return await PurgesAsync(participationId, after, cancellationToken).ConfigureAwait(false);
        }

        var rows = await db.DownlinkMessages.AsNoTracking()
            .Where(m => m.ParticipationId == participationId && m.RecipientSeq > after)
            .OrderBy(m => m.RecipientSeq)
            .Take(PageSize)
            .Select(m => new { m.RecipientSeq, m.MessageJson })
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var messages = new List<DownlinkMessage>();
        var expected = after + 1;
        foreach (var row in rows)
        {
            if (row.RecipientSeq != expected)
            {
                break; // a gap: the missing message has not replicated yet
            }

            messages.Add(JsonSerializer.Deserialize<DownlinkMessage>(row.MessageJson, ContractJson.Options)!);
            expected++;
        }

        return messages;
    }

    /// <summary>
    /// A removed participant receives nothing of the incident any more (FR-319 AC 1), so only the purge-type messages of the queue are
    /// served, also across the gap this leaves: a client applies them at once (ICD-001 section 4.2 rule 2).
    /// </summary>
    private async Task<IReadOnlyList<DownlinkMessage>> PurgesAsync(Guid participationId, long after, CancellationToken cancellationToken)
    {
        var messages = await db.Database
            .SqlQuery<string>(
                $"""
                SELECT message::text AS "Value" FROM downlink_messages
                WHERE participation_id = {participationId} AND recipient_seq > {after}
                  AND message->>'type' IN ('participation-removed', 'incident-disconnect', 'user-blocked', 'purge-incident-data')
                ORDER BY recipient_seq
                """)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return [.. messages.Select(json => JsonSerializer.Deserialize<DownlinkMessage>(json, ContractJson.Options)!)];
    }

    public async Task AcknowledgeAsync(DownlinkAck ack, Guid incidentId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(ack);
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                await AcknowledgeOnceAsync(ack, incidentId, cancellationToken).ConfigureAwait(false);
                return;
            }
            catch (DbUpdateException error) when (error.InnerException is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation } && attempt < 3)
            {
                db.ChangeTracker.Clear(); // a concurrent first acknowledgement created the row: the retry updates it
            }
        }
    }

    private async Task AcknowledgeOnceAsync(DownlinkAck ack, Guid incidentId, CancellationToken cancellationToken)
    {
        if (ack.ThroughSeq < 0)
        {
            throw new DownlinkAckException("throughSeq is negative");
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        var row = await db.DownlinkAcks
            .FromSql($"SELECT * FROM downlink_acks WHERE participation_id = {ack.ParticipationId} FOR UPDATE")
            .SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        var current = row?.ThroughSeq ?? 0;

        // The contiguous prefix held: the client cannot have received more than the server served.
        if (ack.ThroughSeq > current)
        {
            var seqs = await db.DownlinkMessages.AsNoTracking()
                .Where(m => m.ParticipationId == ack.ParticipationId && m.RecipientSeq > current && m.RecipientSeq <= ack.ThroughSeq)
                .Select(m => m.RecipientSeq)
                .ToListAsync(cancellationToken).ConfigureAwait(false);
            if (seqs.Count != ack.ThroughSeq - current)
            {
                throw new DownlinkAckException("throughSeq is beyond the messages held");
            }
        }

        var through = Math.Max(current, ack.ThroughSeq);
        var advanced = through > current;
        var requested = ack.UserAcknowledgedMessageIds ?? [];
        var known = requested.Count == 0
            ? []
            : await db.DownlinkMessages.AsNoTracking()
                .Where(m => m.ParticipationId == ack.ParticipationId && requested.Contains(m.MessageId))
                .Select(m => m.MessageId)
                .ToListAsync(cancellationToken).ConfigureAwait(false);

        if (!advanced && known.Count == 0)
        {
            await transaction.RollbackAsync(cancellationToken).ConfigureAwait(false); // a repeat: nothing new to publish
            return;
        }

        var now = time.GetUtcNow();
        if (row is null)
        {
            db.DownlinkAcks.Add(new DownlinkAckRow { ParticipationId = ack.ParticipationId, ThroughSeq = through, UpdatedAt = now });
        }
        else if (advanced)
        {
            row.ThroughSeq = through;
            row.UpdatedAt = now;
        }

        db.AddToOutbox(
            TelemetryEvents.Envelope(
                TelemetryEvents.DownlinkAcknowledgedType,
                incidentId,
                null,
                now,
                new DownlinkAcknowledgedData
                {
                    ParticipationId = ack.ParticipationId,
                    ThroughSeq = through,
                    UserAcknowledgedMessageIds = known.Count == 0 ? null : known.Order().ToList(),
                }),
            time);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    private async Task<long> AcknowledgedAsync(Guid participationId, CancellationToken cancellationToken) =>
        await db.DownlinkAcks.AsNoTracking().Where(a => a.ParticipationId == participationId).Select(a => a.ThroughSeq).SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false);
}

/// <summary>Stores the messages of <c>sar.operations.downlink-enqueued.v1</c> by <c>(participationId, recipientSeq)</c>, idempotently (ICD-004 section 2.13).</summary>
internal sealed partial class DownlinkProjector(TelemetryDbContext db, TimeProvider time, ILogger<DownlinkProjector> logger)
{
    public const string DownlinkEnqueued = "sar.operations.downlink-enqueued.v1";

    public async ValueTask ProjectAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(envelope);
        if (!string.Equals(envelope.Type, DownlinkEnqueued, StringComparison.Ordinal))
        {
            return; // an event type of a later version
        }

        Guid participation;
        long recipientSeq;
        Guid messageId;
        string message;
        try
        {
            var data = envelope.Data;
            participation = data.GetProperty("participationId").GetGuid();
            var element = data.GetProperty("message");
            recipientSeq = element.GetProperty("recipientSeq").GetInt64();
            messageId = element.GetProperty("messageId").GetGuid();
            // Normalized through the contract type: a message this version cannot read is skipped, not redelivered forever.
            var typed = JsonSerializer.Deserialize<DownlinkMessage>(element.GetRawText(), ContractJson.Options) ?? throw new JsonException("null message");
            message = JsonSerializer.Serialize(typed, ContractJson.Options);
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or KeyNotFoundException or FormatException)
        {
            LogUnreadable(error, envelope.Id);
            return;
        }

        await db.Database.ExecuteSqlInterpolatedAsync(
            $"""
            INSERT INTO downlink_messages (participation_id, recipient_seq, incident_id, message_id, message, stored_at)
            VALUES ({participation}, {recipientSeq}, {envelope.IncidentId}, {messageId}, {message}::jsonb, {time.GetUtcNow()})
            ON CONFLICT (participation_id, recipient_seq) DO NOTHING
            """,
            cancellationToken).ConfigureAwait(false);
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The downlink event {EventId} cannot be read and is skipped")]
    private partial void LogUnreadable(Exception error, Guid eventId);
}
