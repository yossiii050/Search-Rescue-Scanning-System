using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Operations.Alerts.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Alerts;

/// <summary>
/// Writes messages into per-participation downlink queues (ADR-0025 rule 12, ADR-0005 rule 5). The context has an open transaction: the message row, its
/// <c>recipientSeq</c>, and its <c>downlink-enqueued</c> outbox event commit with the cause. <c>recipientSeq</c> comes from a counter row whose lock is held
/// until the transaction ends, so concurrent writers get contiguous numbers and a rolled-back cause leaves no gap.
/// </summary>
internal sealed class DownlinkWriter(AlertsDbContext db, TimeProvider time)
{
    public const string EnqueuedEventType = "sar.operations.downlink-enqueued.v1";

    public async Task<DownlinkMessageRecord> EnqueueAsync(
        Guid incidentId, Guid participationId, string type, bool requiresAck, JsonNode payload, Guid? broadcastId, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(payload);
        var seq = await NextSeqAsync(participationId, cancellationToken).ConfigureAwait(false);
        var messageId = Guid.NewGuid();
        var created = Truncate(now);
        var message = new JsonObject
        {
            ["type"] = type, // the discriminator comes first
            ["recipientSeq"] = seq,
            ["messageId"] = messageId,
            ["createdAt"] = created.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture),
            ["requiresAck"] = requiresAck,
            ["payload"] = payload,
        };
        var json = message.ToJsonString();
        var record = new DownlinkMessageRecord
        {
            MessageId = messageId,
            IncidentId = incidentId,
            ParticipationId = participationId,
            RecipientSeq = seq,
            Type = type,
            RequiresAck = requiresAck,
            MessageJson = json,
            CreatedAt = created,
            BroadcastId = broadcastId,
        };
        db.DownlinkMessages.Add(record);
        var data = new JsonObject { ["participationId"] = participationId, ["message"] = JsonNode.Parse(json) };
        db.AddToOutbox(
            new EventEnvelope
            {
                Id = Guid.NewGuid(),
                Type = EnqueuedEventType,
                Source = "operations",
                Time = now,
                IncidentId = incidentId,
                Data = JsonSerializer.SerializeToElement(data, ContractJson.Options),
            },
            time);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return record;
    }

    public Task<DownlinkMessageRecord> NotifyAsync(FieldNotification n, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(n);
        var refs = new JsonObject();
        AddRef(refs, "teamId", n.TeamId);
        AddRef(refs, "taskId", n.TaskId);
        AddRef(refs, "assignmentId", n.AssignmentId);
        AddRef(refs, "invitationId", n.InvitationId);
        var payload = new JsonObject
        {
            ["code"] = n.Code,
            ["refs"] = refs,
            ["data"] = n.Data is { } d ? JsonNode.Parse(d.GetRawText()) : new JsonObject(),
        };
        return EnqueueAsync(n.IncidentId, n.ParticipationId, DownlinkMessageTypes.FieldNotification, false, payload, null, now, cancellationToken);
    }

    public Task<DownlinkMessageRecord> CheckOutConfirmedAsync(Guid incidentId, Guid participationId, Guid eventId, DateTimeOffset now, CancellationToken cancellationToken) =>
        EnqueueAsync(incidentId, participationId, "check-out-confirmed", false, new JsonObject { ["eventId"] = eventId }, null, now, cancellationToken);

    public Task<DownlinkMessageRecord> IncidentDisconnectAsync(Guid incidentId, Guid participationId, DateTimeOffset now, CancellationToken cancellationToken) =>
        EnqueueAsync(incidentId, participationId, DownlinkMessageTypes.IncidentDisconnect, true, new JsonObject(), null, now, cancellationToken);

    public Task<DownlinkMessageRecord> ParticipationRemovedAsync(Guid incidentId, Guid participationId, DateTimeOffset now, CancellationToken cancellationToken) =>
        EnqueueAsync(incidentId, participationId, DownlinkMessageTypes.ParticipationRemoved, false, new JsonObject(), null, now, cancellationToken);

    private static void AddRef(JsonObject refs, string name, Guid? id)
    {
        if (id is { } value)
        {
            refs[name] = value;
        }
    }

    private async Task<long> NextSeqAsync(Guid participationId, CancellationToken cancellationToken)
    {
        var rows = await db.Database.SqlQuery<long>(
            $"INSERT INTO alerts.downlink_counters (participation_id, last_seq) VALUES ({participationId}, 1) ON CONFLICT (participation_id) DO UPDATE SET last_seq = downlink_counters.last_seq + 1 RETURNING last_seq AS \"Value\"")
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return rows.Single();
    }

    private static DateTimeOffset Truncate(DateTimeOffset value) => new(value.Ticks - (value.Ticks % TimeSpan.TicksPerMillisecond), value.Offset);
}
