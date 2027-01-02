using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Participation.Contracts;
using Sar.Operations.Tasking.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Alerts;

/// <summary>
/// Consumes <c>priority-event-received</c> and <c>comm-status-changed</c> from the TELEMETRY stream (ICD-004 section 2.14): raises and clears alerts,
/// ends a participation on <c>check-out</c> (FR-317), and resolves on <c>false-alarm-cancel</c> (FR-807). Idempotent by event id (table <c>processed_events</c>).
/// </summary>
internal sealed partial class TelemetryAlertsConsumer(IServiceScopeFactory scopes, IEventBus bus, ILogger<TelemetryAlertsConsumer> logger) : BackgroundService
{
    public const string Durable = "operations-alerts";
    public const string PriorityEvent = "sar.telemetry.priority-event-received.v1";
    public const string CommStatus = "sar.telemetry.comm-status-changed.v1";
    public const string DownlinkAck = "sar.telemetry.downlink-acknowledged.v1";

    [LoggerMessage(Level = LogLevel.Warning, Message = "The alerts consumer stopped; retrying")]
    private static partial void Stopped(ILogger logger, Exception exception);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var options = new EventConsumerOptions("TELEMETRY", Durable, ["sar.telemetry.priority-event-received.*", "sar.telemetry.comm-status-changed.*", "sar.telemetry.downlink-acknowledged.*"]) { MaxDeliver = 100 };
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await bus.ConsumeAsync(options, HandleAsync, stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception)
            {
                Stopped(logger, exception);
                await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken).ConfigureAwait(false);
            }
        }
    }

    internal async ValueTask HandleAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(envelope);
        if (envelope.Type is not (PriorityEvent or CommStatus or DownlinkAck))
        {
            return;
        }

        await using var scope = scopes.CreateAsyncScope();
        var processor = scope.ServiceProvider.GetRequiredService<TelemetryAlertsProcessor>();
        try
        {
            if (envelope.Type == PriorityEvent)
            {
                await processor.PriorityEventAsync(envelope, cancellationToken).ConfigureAwait(false);
            }
            else if (envelope.Type == DownlinkAck)
            {
                await processor.DownlinkAcknowledgedAsync(envelope, cancellationToken).ConfigureAwait(false);
            }
            else
            {
                await processor.CommStatusAsync(envelope, cancellationToken).ConfigureAwait(false);
            }
        }
        catch (JsonException)
        {
            // An event outside the contract can never be applied: do not redeliver it.
        }
    }
}

/// <summary>The effects of one consumed telemetry event, in one Alerts transaction (apart from the Participation and Tasking commands it calls first).</summary>
internal sealed class TelemetryAlertsProcessor(
    AlertsDbContext db, AlertEngineFactory engines, IEventLog log, IParticipationTasking participations, IParticipationService participationService,
    ITaskService tasks, ITeamDirectory teams, ILastHeard lastHeard, IParticipationContacts contacts, IIncidentDirectory incidents, TimeProvider time)
{
    private const string Actor = "system";
    private const string AfterEndKey = "afterParticipationEnded";

    public async Task PriorityEventAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        var data = JsonSerializer.Deserialize<PriorityEventReceivedData>(envelope.Data.GetRawText(), ContractJson.Options) ?? throw new JsonException("priority-event.received without data");
        if (await IsProcessedAsync(envelope.Id, cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        var now = Truncate(time.GetUtcNow());
        var participation = await participations.GetAsync(data.ParticipationId, cancellationToken).ConfigureAwait(false);
        var dropped = participation is null || participation.IncidentId != envelope.IncidentId
            || (IsTerminal(participation.State) && !await ReachesAfterEndAsync(participation, data.Type, cancellationToken).ConfigureAwait(false));
        if (!dropped && data.Type == "check-out")
        {
            await CheckOutAsync(data, cancellationToken).ConfigureAwait(false); // its own transactions; every step is idempotent
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        if (!await MarkProcessedAsync(envelope.Id, now, cancellationToken).ConfigureAwait(false))
        {
            return; // a concurrent delivery won
        }

        var engine = engines.Create(db);
        if (!dropped)
        {
            await ApplyPriorityAsync(engine, envelope, data, participation!, now, cancellationToken).ConfigureAwait(false);
        }

        // ICD-004 section 6: every received event is logged; one for an unknown or terminal participation is logged and dropped (section 2.14).
        await log.AppendAsync(db, new LogEntryDraft(envelope.IncidentId, Actor, LogEntryTypes.PriorityEventReceived,
            [new LogRef { Kind = "participation", Id = data.ParticipationId }],
            LogEntryDraft.DataOf(dropped ? new { eventId = data.EventId, type = data.Type, dropped = true } : new { eventId = data.EventId, type = data.Type })), cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Delivery status (ICD-004 section 1.20, ADR-0025 rule 14, FR-509 AC 3): <c>delivered</c> for every message up to <c>throughSeq</c>, <c>acknowledged</c> for
    /// each listed id. It comes from this event only, never from a send. Every broadcast whose recipients changed publishes <c>broadcast-upserted</c>.
    /// </summary>
    public async Task DownlinkAcknowledgedAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        var data = JsonSerializer.Deserialize<DownlinkAcknowledgedData>(envelope.Data.GetRawText(), ContractJson.Options) ?? throw new JsonException("downlink-acknowledged without data");
        if (await IsProcessedAsync(envelope.Id, cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        if (data.ThroughSeq < 0)
        {
            throw new JsonException("downlink-acknowledged with a negative throughSeq");
        }

        var now = Truncate(time.GetUtcNow());
        var acknowledged = data.UserAcknowledgedMessageIds?.ToHashSet() ?? [];
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        if (!await MarkProcessedAsync(envelope.Id, now, cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        var messages = await db.DownlinkMessages
            .Where(m => m.ParticipationId == data.ParticipationId && m.IncidentId == envelope.IncidentId
                && ((m.RecipientSeq <= data.ThroughSeq && m.DeliveredAt == null) || (acknowledged.Contains(m.MessageId) && m.RequiresAck && m.AcknowledgedAt == null)))
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var changedBroadcasts = new SortedSet<Guid>();
        foreach (var message in messages)
        {
            var changed = false;
            if (message.RecipientSeq <= data.ThroughSeq && message.DeliveredAt is null)
            {
                message.DeliveredAt = now;
                changed = true;
            }

            if (message.RequiresAck && acknowledged.Contains(message.MessageId) && message.AcknowledgedAt is null) // only user-visible critical messages are acknowledged by the user (FR-811 AC 2)
            {
                message.AcknowledgedAt = now;
                message.DeliveredAt ??= now; // a user acknowledgement implies the message arrived
                changed = true;
            }

            if (changed && message.BroadcastId is { } broadcastId)
            {
                changedBroadcasts.Add(broadcastId);
            }
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        var broadcasts = new BroadcastEngine(db, log, time);
        foreach (var broadcastId in changedBroadcasts)
        {
            await broadcasts.StatusChangedAsync(broadcastId, now, cancellationToken).ConfigureAwait(false);
        }

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task CommStatusAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        var data = JsonSerializer.Deserialize<CommStatusChangedData>(envelope.Data.GetRawText(), ContractJson.Options) ?? throw new JsonException("comm-status.changed without data");
        if (await IsProcessedAsync(envelope.Id, cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        var now = Truncate(time.GetUtcNow());
        var participation = await participations.GetAsync(data.ParticipationId, cancellationToken).ConfigureAwait(false);
        var open = participation is not null && participation.IncidentId == envelope.IncidentId && !IsTerminal(participation.State);
        var led = open ? (await teams.ListAsync(envelope.IncidentId, cancellationToken).ConfigureAwait(false)).Where(t => t.LeaderParticipationId == data.ParticipationId).ToList() : [];

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        if (!await MarkProcessedAsync(envelope.Id, now, cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        if (open)
        {
            var engine = engines.Create(db);
            var incidentId = envelope.IncidentId;
            var self = new AlertSelector(incidentId, ParticipationId: data.ParticipationId);
            switch (data.CommStatus)
            {
                case "lost-contact":
                    var heard = await lastHeard.GetPositionAsync(data.ParticipationId, cancellationToken).ConfigureAwait(false); // FR-511 AC 2
                    var hasPhone = await contacts.HasPhoneAsync(data.ParticipationId, cancellationToken).ConfigureAwait(false);
                    await engine.RaiseAsync(new RaiseAlert(incidentId, AlertTypes.LostContact, Actor, now, ParticipationId: data.ParticipationId, TeamId: participation!.TeamId,
                        Position: heard is null ? null : new AlertPosition { Lat = heard.Lat, Lon = heard.Lon, HorizontalAccuracyM = heard.HorizontalAccuracyM },
                        Data: LogEntryDraft.DataOf(new { lastDataReceivedAt = data.LastDataReceivedAt, hasPhone })), cancellationToken).ConfigureAwait(false);
                    break;
                case "probably-battery-depleted":
                    // FR-511 AC 3: replaces Lost contact.
                    await engine.ResolveAsync(self with { Type = AlertTypes.LostContact }, AlertCauses.AutoCleared, null, null, now, cancellationToken).ConfigureAwait(false);
                    await engine.RaiseAsync(new RaiseAlert(incidentId, AlertTypes.ProbablyBatteryDepleted, Actor, now, ParticipationId: data.ParticipationId, TeamId: participation!.TeamId,
                        Data: LogEntryDraft.DataOf(new { lastDataReceivedAt = data.LastDataReceivedAt })), cancellationToken).ConfigureAwait(false);
                    break;
                case "ok" or "no-comms": // FR-803 AC 2
                    await engine.ResolveAsync(self with { Type = AlertTypes.LostContact }, AlertCauses.AutoCleared, null, null, now, cancellationToken).ConfigureAwait(false);
                    await engine.ResolveAsync(self with { Type = AlertTypes.ProbablyBatteryDepleted }, AlertCauses.AutoCleared, null, null, now, cancellationToken).ConfigureAwait(false);
                    break;
                default:
                    break; // an unknown status changes nothing (additive catalog)
            }

            // FR-314 AC 1 and AC 4: a leader who cannot be reached leaves the team without one, until the leader's communication returns.
            foreach (var team in led.Where(t => !string.Equals(t.SupervisionMode, "c2", StringComparison.Ordinal)))
            {
                if (data.CommStatus is "lost-contact" or "probably-battery-depleted")
                {
                    var raised = await engine.RaiseAsync(new RaiseAlert(incidentId, AlertTypes.TeamWithoutLeader, Actor, now, TeamId: team.TeamId, Data: LogEntryDraft.DataOf(new { cause = data.CommStatus })), cancellationToken).ConfigureAwait(false);
                    if (raised.Created)
                    {
                        // FR-314: the members are told that their team has no leader to reach.
                        var writer = new DownlinkWriter(db, time);
                        foreach (var member in (await participations.ListTeamMembersAsync(team.TeamId, cancellationToken).ConfigureAwait(false)).Where(m => m.ParticipationId != data.ParticipationId))
                        {
                            await writer.NotifyAsync(new FieldNotification(incidentId, member.ParticipationId, FieldNotificationCodes.TeamWithoutLeader, TeamId: team.TeamId, Data: LogEntryDraft.DataOf(new { cause = data.CommStatus })), now, cancellationToken).ConfigureAwait(false);
                        }
                    }

                }
                else
                {
                    await engine.ResolveAsync(new AlertSelector(incidentId, AlertTypes.TeamWithoutLeader, TeamId: team.TeamId), AlertCauses.AutoCleared, null, null, now, cancellationToken).ConfigureAwait(false);
                }
            }
        }

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    private static async Task ApplyPriorityAsync(AlertEngine engine, EventEnvelope envelope, PriorityEventReceivedData data, WorkingParticipation participation, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var payload = data.Payload;
        var position = data.Position is { } p ? new AlertPosition { Lat = p.Lat, Lon = p.Lon, HorizontalAccuracyM = p.HorizontalAccuracyM } : null;
        RaiseAlert Raise(string type, string? text = null, string? reportText = null, object? alertData = null) =>
            new(envelope.IncidentId, type, Actor, now, ParticipationId: data.ParticipationId, TeamId: participation.TeamId, Position: position, SourceEventId: data.EventId,
                Text: text, ReportText: reportText, Data: alertData is null ? null : LogEntryDraft.DataOf(alertData));
        var late = IsTerminal(participation.State);
        var lateData = late ? new Dictionary<string, object> { [AfterEndKey] = true } : null;

        switch (data.Type)
        {
            case "sos":
                var sosData = lateData ?? [];
                if (data.BatteryPct is { } battery)
                {
                    sosData["batteryPct"] = battery;
                }

                await engine.RaiseAsync(Raise(AlertTypes.Sos, TextOf(payload), alertData: sosData.Count > 0 ? sosData : null), cancellationToken).ConfigureAwait(false);
                break;
            case "critical-finding":
                await engine.RaiseAsync(Raise(AlertTypes.CriticalFinding, TextOf(payload), alertData: lateData), cancellationToken).ConfigureAwait(false);
                break;
            case "subject-found":
                await engine.RaiseAsync(Raise(AlertTypes.SubjectFound, reportText: TextOf(payload), alertData: lateData), cancellationToken).ConfigureAwait(false);
                break;
            case "battery-critical":
                // The device time of the event: reports are compared with it, on the same clock (FR-316).
                object crossing = data.BatteryPct is { } level ? new { batteryPct = level, deviceTime = data.DeviceTime } : new { deviceTime = data.DeviceTime };
                await engine.RaiseAsync(Raise(AlertTypes.BatteryCritical, alertData: crossing), cancellationToken).ConfigureAwait(false);
                break;
            case "false-alarm-cancel" when payload is { } cancel && cancel.TryGetProperty("cancelsEventId", out var id) && id.TryGetGuid(out var cancelsEventId):
                // FR-807 AC 2: only the sender's own alert resolves; the sender's In distress clears with it (FR-808 AC 1).
                await engine.ResolveAsync(new AlertSelector(envelope.IncidentId, ParticipationId: data.ParticipationId, SourceEventId: cancelsEventId), AlertCauses.FalseAlarm, Actor, null, now, cancellationToken).ConfigureAwait(false);
                break;
            case "priority-event-details" when payload is { } details && details.TryGetProperty("detailsForEventId", out var target) && target.TryGetGuid(out var targetEventId)
                && TextOf(payload) is { Length: > 0 } added:
                await engine.AddTextAsync(envelope.IncidentId, data.ParticipationId, targetEventId, data.EventId, added, now, Actor, cancellationToken).ConfigureAwait(false);
                break;
            default:
                break; // check-out was applied before this transaction; an unknown type is only logged (additive catalog)
        }
    }

    private async Task CheckOutAsync(PriorityEventReceivedData data, CancellationToken cancellationToken)
    {
        // FR-408: the outcome is applied while the participation still works on its assignment; then it ends (FR-317), which raises participant-checked-out.
        if (data.Payload is { } payload && payload.TryGetProperty("taskOutcome", out var outcome) && outcome.GetString() is { Length: > 0 } code)
        {
            var reason = payload.TryGetProperty("reason", out var r) ? r.GetString() : null;
            var applied = await tasks.ReportCheckOutOutcomeAsync(data.ParticipationId, code, reason, Actor, cancellationToken).ConfigureAwait(false);
            ThrowIfRetryable(applied?.Status);
        }

        var result = await participationService.CheckOutAsync(data.ParticipationId, data.EventId, Actor, cancellationToken).ConfigureAwait(false);
        ThrowIfRetryable(result.Status);
    }

    private static string? TextOf(JsonElement? payload) =>
        payload is { ValueKind: JsonValueKind.Object } p && p.TryGetProperty("text", out var text) && text.ValueKind == JsonValueKind.String ? text.GetString() : null;

    /// <summary>A concurrent change (409) or a server fault is transient: fail so the bus redelivers (every step is idempotent). Permanent rejections are dropped.</summary>
    private static void ThrowIfRetryable(int? status)
    {
        if (status is 409 or >= 500)
        {
            throw new InvalidOperationException($"Check-out step failed with status {status}; the event will be redelivered.");
        }
    }

    private static bool IsTerminal(string state) => state is "checked-out" or "removed" or "rejected";

    /// <summary>
    /// A call for help is not lost because the sender's participation ended meanwhile, for example while the phone was offline (OQ-221).
    /// A rejected join request never took part, and a closed incident stays read-only (FR-214 AC 1).
    /// </summary>
    private async Task<bool> ReachesAfterEndAsync(WorkingParticipation participation, string type, CancellationToken cancellationToken) =>
        participation.State is "checked-out" or "removed"
        && type is "sos" or "critical-finding" or "subject-found" or "false-alarm-cancel" or "priority-event-details"
        && await incidents.FindAsync(participation.IncidentId, cancellationToken).ConfigureAwait(false) is { State: "open" };

    private Task<bool> IsProcessedAsync(Guid eventId, CancellationToken cancellationToken) =>
        db.ProcessedEvents.AsNoTracking().AnyAsync(e => e.EventId == eventId, cancellationToken);

    /// <summary>Records the event as applied in the open transaction; false when a concurrent delivery already did.</summary>
    private async Task<bool> MarkProcessedAsync(Guid eventId, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var inserted = await db.Database.ExecuteSqlInterpolatedAsync(
            $"INSERT INTO alerts.processed_events (event_id, at) VALUES ({eventId}, {now}) ON CONFLICT (event_id) DO NOTHING", cancellationToken).ConfigureAwait(false);
        return inserted == 1;
    }

    private static DateTimeOffset Truncate(DateTimeOffset value) => new(value.Ticks - (value.Ticks % TimeSpan.TicksPerMillisecond), value.Offset);
}
