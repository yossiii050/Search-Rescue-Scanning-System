using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;
using Sar.Operations.Participation.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Alerts;

/// <summary>
/// Creates and updates broadcasts inside one transaction (ADR-0025 rule 16): the broadcast, one <c>critical-broadcast</c> message per recipient, the
/// stream sequence, the <c>broadcast-upserted</c> event, and the log entry commit together.
/// </summary>
internal sealed class BroadcastEngine(AlertsDbContext db, IEventLog log, TimeProvider time)
{
    public const string EventType = "sar.operations.broadcast-upserted.v1";
    public const int TextMax = 500;

    public static readonly IReadOnlyList<string> Templates = BroadcastTemplateCodes.All;

    public async Task<Broadcast> CreateAsync(
        Guid incidentId, string scopeKind, Guid? teamId, string? templateCode, string text, Guid? requestId, string actor, IReadOnlyList<Guid> recipients, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var created = Truncate(now);
        var record = new BroadcastRecord
        {
            Id = Guid.NewGuid(),
            IncidentId = incidentId,
            ScopeKind = scopeKind,
            TeamId = teamId,
            TemplateCode = templateCode,
            Text = text,
            CreatedAt = created,
            CreatedBy = actor,
            RequestId = requestId,
            Version = 1,
        };
        db.Broadcasts.Add(record);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        var writer = new DownlinkWriter(db, time);
        foreach (var participationId in recipients)
        {
            var payload = new JsonObject { ["text"] = text, ["broadcastId"] = record.Id };
            if (templateCode is not null)
            {
                payload["templateCode"] = templateCode;
            }

            await writer.EnqueueAsync(incidentId, participationId, DownlinkMessageTypes.CriticalBroadcast, true, payload, record.Id, now, cancellationToken).ConfigureAwait(false);
        }

        var broadcast = await ReadAsync(record, cancellationToken).ConfigureAwait(false);
        await PublishAsync(broadcast, now, cancellationToken).ConfigureAwait(false);
        await log.AppendAsync(
            db,
            new LogEntryDraft(
                incidentId,
                actor,
                LogEntryTypes.BroadcastSent,
                [new LogRef { Kind = "broadcast", Id = record.Id }],
                LogEntryDraft.DataOf(new { broadcastId = record.Id, scope = scopeKind, teamId, templateCode, recipients = recipients.Count })),
            cancellationToken).ConfigureAwait(false);
        return broadcast;
    }

    /// <summary>Raises the version of a broadcast after a recipient status change and publishes it (FR-509 AC 3).</summary>
    public async Task StatusChangedAsync(Guid broadcastId, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var record = await db.Broadcasts.SingleAsync(b => b.Id == broadcastId, cancellationToken).ConfigureAwait(false);
        record.Version++;
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await PublishAsync(await ReadAsync(record, cancellationToken).ConfigureAwait(false), now, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Broadcast> ReadAsync(BroadcastRecord record, CancellationToken cancellationToken)
    {
        var messages = await db.DownlinkMessages.AsNoTracking().Where(m => m.BroadcastId == record.Id).OrderBy(m => m.CreatedAt).ThenBy(m => m.RecipientSeq).ToListAsync(cancellationToken).ConfigureAwait(false);
        return ToBroadcast(record, messages);
    }

    public static Broadcast ToBroadcast(BroadcastRecord record, IEnumerable<DownlinkMessageRecord> messages) => new()
    {
        BroadcastId = record.Id,
        IncidentId = record.IncidentId,
        Scope = new BroadcastScope { Kind = record.ScopeKind, TeamId = record.TeamId },
        TemplateCode = record.TemplateCode,
        Text = record.Text,
        CreatedAt = record.CreatedAt,
        CreatedBy = record.CreatedBy,
        Recipients =
        [
            .. messages.Select(m => new BroadcastRecipient
            {
                ParticipationId = m.ParticipationId,
                MessageId = m.MessageId,
                Status = m.AcknowledgedAt is not null ? "acknowledged" : m.DeliveredAt is not null ? "delivered" : "pending",
                DeliveredAt = m.DeliveredAt,
                AcknowledgedAt = m.AcknowledgedAt,
            }),
        ],
        Version = record.Version,
    };

    private async Task PublishAsync(Broadcast broadcast, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var seq = await OperationsSequence.NextAsync(db, broadcast.IncidentId, cancellationToken).ConfigureAwait(false);
        db.AddToOutbox(
            new EventEnvelope
            {
                Id = Guid.NewGuid(),
                Type = EventType,
                Source = "operations",
                Time = now,
                IncidentId = broadcast.IncidentId,
                StreamSeq = seq,
                Data = JsonSerializer.SerializeToElement(broadcast, ContractJson.Options),
            },
            time);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
    }

    private static DateTimeOffset Truncate(DateTimeOffset value) => new(value.Ticks - (value.Ticks % TimeSpan.TicksPerMillisecond), value.Offset);
}

/// <summary>Critical broadcasts (FR-811, ICD-004 section 1.19): recipients are the non-terminal, approved participations in scope at the moment of sending (ADR-0025 rule 16).</summary>
internal sealed class BroadcastService(AlertsDbContext db, IIncidentDirectory incidents, IParticipationAccountability participations, ITeamDirectory teams, IEventLog log, TimeProvider time)
    : IBroadcastService, IBroadcastSnapshotSource
{
    public async Task<BroadcastResult> SendAsync(Guid incidentId, SendBroadcastRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var text = request.Text?.Trim() ?? string.Empty;
        var scope = request.Scope;
        var scopeValid = scope is not null
            && ((string.Equals(scope.Kind, BroadcastScopes.All, StringComparison.Ordinal) && scope.TeamId is null)
                || (string.Equals(scope.Kind, BroadcastScopes.Team, StringComparison.Ordinal) && scope.TeamId is not null));
        if (!scopeValid || text.Length is 0 or > BroadcastEngine.TextMax || (request.TemplateCode is { } code && !BroadcastEngine.Templates.Contains(code, StringComparer.Ordinal)))
        {
            return BroadcastResult.Rejected(400, BroadcastReasonCodes.SchemaInvalid);
        }

        var existing = await db.Broadcasts.AsNoTracking().SingleOrDefaultAsync(b => b.IncidentId == incidentId && b.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
        if (existing is not null)
        {
            return BroadcastResult.Ok(await new BroadcastEngine(db, log, time).ReadAsync(existing, cancellationToken).ConfigureAwait(false), 200);
        }

        var incident = await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is not { State: "open" })
        {
            return BroadcastResult.Rejected(422, BroadcastReasonCodes.IncidentNotOpen); // allowed while demobilizing: the incident is still open
        }

        if (scope!.TeamId is { } teamId)
        {
            var team = await teams.GetAsync(teamId, cancellationToken).ConfigureAwait(false);
            if (team is null || team.IncidentId != incidentId)
            {
                return BroadcastResult.Rejected(404, BroadcastReasonCodes.TeamNotFound);
            }
        }

        var recipients = await RecipientsAsync(incidentId, scope.TeamId, cancellationToken).ConfigureAwait(false);
        if (recipients.Count == 0)
        {
            return BroadcastResult.Rejected(422, BroadcastReasonCodes.NoRecipients);
        }

        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
            var broadcast = await new BroadcastEngine(db, log, time).CreateAsync(
                incidentId, scope.Kind, scope.TeamId, request.TemplateCode, text, request.RequestId, actor, recipients, time.GetUtcNow(), cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            return BroadcastResult.Ok(broadcast, 201);
        }
        catch (DbUpdateException exception) when (exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: "ux_broadcasts_request" })
        {
            db.ChangeTracker.Clear();
            var winner = await db.Broadcasts.AsNoTracking().SingleAsync(b => b.IncidentId == incidentId && b.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
            return BroadcastResult.Ok(await new BroadcastEngine(db, log, time).ReadAsync(winner, cancellationToken).ConfigureAwait(false), 200);
        }
    }

    public async Task<BroadcastList> ListAsync(Guid incidentId, CancellationToken cancellationToken) =>
        new() { Items = [.. (await GetBroadcastsAsync(incidentId, cancellationToken).ConfigureAwait(false)).OrderByDescending(b => b.CreatedAt)] };

    public async Task<IReadOnlyList<Broadcast>> GetBroadcastsAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var records = await db.Broadcasts.AsNoTracking().Where(b => b.IncidentId == incidentId).OrderBy(b => b.CreatedAt).ThenBy(b => b.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        var ids = records.Select(r => r.Id).ToList();
        var messages = (await db.DownlinkMessages.AsNoTracking().Where(m => m.BroadcastId != null && ids.Contains(m.BroadcastId.Value)).OrderBy(m => m.CreatedAt).ThenBy(m => m.RecipientSeq).ToListAsync(cancellationToken).ConfigureAwait(false))
            .ToLookup(m => m.BroadcastId!.Value);
        return [.. records.Select(r => BroadcastEngine.ToBroadcast(r, messages[r.Id]))];
    }

    private async Task<IReadOnlyList<Guid>> RecipientsAsync(Guid incidentId, Guid? teamId, CancellationToken cancellationToken) =>
        await BroadcastRecipients.ListAsync(participations, incidentId, teamId, cancellationToken).ConfigureAwait(false);
}

internal static class BroadcastRecipients
{
    private static readonly string[] EndedStates = ["checked-out", "removed", "rejected"];
    private static readonly string[] NotRecipientStates = ["pending-approval", .. EndedStates];

    /// <summary>The non-terminal participations that are not <c>pending-approval</c>, optionally of one team (ADR-0025 rule 16).</summary>
    public static async Task<IReadOnlyList<Guid>> ListAsync(IParticipationAccountability participations, Guid incidentId, Guid? teamId, CancellationToken cancellationToken)
    {
        return await ListExceptAsync(participations, incidentId, teamId, NotRecipientStates, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Every participation that has not ended, a pending join request included: all of their devices must purge (FR-1008).</summary>
    public static Task<IReadOnlyList<Guid>> ListNotEndedAsync(IParticipationAccountability participations, Guid incidentId, CancellationToken cancellationToken) =>
        ListExceptAsync(participations, incidentId, null, EndedStates, cancellationToken);

    private static async Task<IReadOnlyList<Guid>> ListExceptAsync(IParticipationAccountability participations, Guid incidentId, Guid? teamId, string[] excluded, CancellationToken cancellationToken)
    {
        var items = await participations.ListAsync(incidentId, cancellationToken).ConfigureAwait(false);
        // The accountability list keeps removed participations until they are accounted for (FR-212): they are not recipients. Sorted, so writers lock queues in one order.
        return [.. items.Where(i => !excluded.Contains(i.State, StringComparer.Ordinal) && (teamId is null || i.TeamId == teamId)).Select(i => i.ParticipationId).Order()];
    }
}

/// <summary>FR-211 AC 2: ending the search sends the <c>search-ended-return</c> template to every recipient in the end-search transaction. It carries no incident details.</summary>
internal sealed class BroadcastEndSearchHook(IParticipationAccountability participations, IEventLog log, TimeProvider time) : IIncidentEndSearchHook
{
    public async Task OnSearchEndedAsync(DbContext unitOfWork, Guid incidentId, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(unitOfWork);
        var recipients = await BroadcastRecipients.ListAsync(participations, incidentId, null, cancellationToken).ConfigureAwait(false);
        if (recipients.Count == 0)
        {
            return; // with no recipients no broadcast is created (ICD-004 section 1.19)
        }

        await using var context = AlertsUnit.Open(unitOfWork);
        // The backend has no display text (ADR-0017): the text is the template code, rendered by the clients.
        await new BroadcastEngine(context, log, time).CreateAsync(
            incidentId, BroadcastScopes.All, null, BroadcastScopes.SearchEndedReturn, BroadcastScopes.SearchEndedReturn, null, "system", recipients, now, cancellationToken).ConfigureAwait(false);
    }
}

/// <summary>
/// FR-1008: cutting field access queues <c>incident-disconnect</c> for every participant who has not left, in the same transaction. It carries no
/// incident details, and asks for a confirmation as other critical messages do (FR-811 AC 2).
/// </summary>
internal sealed class DownlinkDisconnectHook(IParticipationAccountability participations, TimeProvider time) : IIncidentDisconnectHook
{
    public async Task OnDisconnectedAsync(DbContext unitOfWork, Guid incidentId, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(unitOfWork);
        var recipients = await BroadcastRecipients.ListNotEndedAsync(participations, incidentId, cancellationToken).ConfigureAwait(false);
        await using var context = AlertsUnit.Open(unitOfWork);
        var writer = new DownlinkWriter(context, time);
        foreach (var participationId in recipients)
        {
            await writer.IncidentDisconnectAsync(incidentId, participationId, now, cancellationToken).ConfigureAwait(false);
        }
    }
}

/// <summary>The <see cref="IDownlink"/> of the Alerts &amp; Messaging module: queues a message in the transaction of the caller.</summary>
internal sealed class DownlinkApi(TimeProvider time) : IDownlink
{
    public async Task NotifyAsync(DbContext unitOfWork, FieldNotification notification, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(unitOfWork);
        await using var context = AlertsUnit.Open(unitOfWork);
        await new DownlinkWriter(context, time).NotifyAsync(notification, now, cancellationToken).ConfigureAwait(false);
    }

    public async Task CheckOutConfirmedAsync(DbContext unitOfWork, Guid incidentId, Guid participationId, Guid eventId, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(unitOfWork);
        await using var context = AlertsUnit.Open(unitOfWork);
        await new DownlinkWriter(context, time).CheckOutConfirmedAsync(incidentId, participationId, eventId, now, cancellationToken).ConfigureAwait(false);
    }

    public async Task ParticipationRemovedAsync(DbContext unitOfWork, Guid incidentId, Guid participationId, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(unitOfWork);
        await using var context = AlertsUnit.Open(unitOfWork);
        await new DownlinkWriter(context, time).ParticipationRemovedAsync(incidentId, participationId, now, cancellationToken).ConfigureAwait(false);
    }
}
