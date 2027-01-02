using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Kernel;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Alerts;

/// <summary>
/// Creates, changes, and publishes alerts inside one transaction (ADR-0025 rules 1, 3, 9; FR-801 AC 2): the alert row, its stream sequence, its
/// <c>alert-upserted</c> outbox event, and its log entry commit together. The context has an open transaction (its own or the caller's).
/// </summary>
internal sealed class AlertEngine(AlertsDbContext db, IAlertCatalog catalog, IEventLog log, TimeProvider time, AlertDelivery? delivery = null)
{
    public const string EventType = "sar.operations.alert-upserted.v1";
    private const int TextMax = 1000;

    public async Task<RaiseAlertResult> RaiseAsync(RaiseAlert request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var entry = catalog.Find(request.Type) ?? throw new ArgumentException($"Unknown alert type '{request.Type}'.", nameof(request));

        // Serialize raisers of one incident before the uniqueness check, so two concurrent raisers of one cause cannot both create it
        // (the stream sequence is taken later and must not be spent on a duplicate).
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({request.IncidentId.ToString()}, 7))", cancellationToken).ConfigureAwait(false);

        var existing = await FindOpenCauseAsync(request, cancellationToken).ConfigureAwait(false);
        if (existing is not null)
        {
            return new RaiseAlertResult(ToAlert(existing), false);
        }

        var isInfo = string.Equals(entry.Level, AlertLevels.Info, StringComparison.Ordinal);
        var subjectFound = string.Equals(request.Type, AlertTypes.SubjectFound, StringComparison.Ordinal);
        var text = subjectFound || string.IsNullOrWhiteSpace(request.Text) ? null : Truncate(request.Text.Trim(), TextMax);
        var reportText = subjectFound && !string.IsNullOrWhiteSpace(request.ReportText) ? Truncate(request.ReportText.Trim(), 2000) : null;
        var now = Truncate(request.Now);
        var record = new AlertRecord
        {
            Id = Guid.NewGuid(),
            IncidentId = request.IncidentId,
            Type = request.Type,
            Level = entry.Level,
            State = isInfo ? AlertStates.Resolved : AlertStates.Open,
            RaisedAt = now,
            ParticipationId = request.ParticipationId,
            TeamId = request.TeamId,
            TaskId = request.TaskId,
            PositionLat = request.Position?.Lat,
            PositionLon = request.Position?.Lon,
            PositionAccuracyM = request.Position?.HorizontalAccuracyM,
            SourceEventId = request.SourceEventId,
            Text = text,
            HasReportText = reportText is not null,
            DataJson = (request.Data ?? LogEntryDraft.EmptyData).GetRawText(),
            ResolutionCause = isInfo ? AlertCauses.Info : null,
            ResolvedAt = isInfo ? now : null,
            ChangedBy = request.Actor,
            ChangedAt = now,
            Version = 1,
        };
        db.Alerts.Add(record);
        var report = reportText is null ? null : new ReportTextRecord { AlertId = record.Id, Text = reportText };
        if (report is not null)
        {
            db.ReportTexts.Add(report);
        }

        var attached = new List<string>();
        if (request.SourceEventId is { } source && request.ParticipationId is { } sender)
        {
            var waiting = await db.PendingTexts.Where(t => t.SourceEventId == source && t.ParticipationId == sender && t.IncidentId == request.IncidentId)
                .OrderBy(t => t.At).ToListAsync(cancellationToken).ConfigureAwait(false);
            foreach (var pending in waiting)
            {
                report = Attach(record, report, pending.Text, pending.At);
                db.PendingTexts.Remove(pending);
                attached.Add(pending.Text);
            }
        }

        await PersistAsync(record, LogEntryTypes.AlertRaised, request.Actor, cancellationToken).ConfigureAwait(false);
        foreach (var added in attached)
        {
            // A text that arrived before its report is logged like any other added text (ICD-004 section 6).
            await log.AppendAsync(db, LogDraft(record, LogEntryTypes.AlertTextAdded, request.Actor, added), cancellationToken).ConfigureAwait(false);
        }
        return new RaiseAlertResult(ToAlert(record), true);
    }

    /// <summary>
    /// Text added to a report after it was sent (FR-806 AC 3): it joins the sender's own alert of that event, in any state, without changing the state and
    /// without a second alert. Before that alert exists it waits for it.
    /// </summary>
    public async Task AddTextAsync(Guid incidentId, Guid participationId, Guid sourceEventId, Guid eventId, string text, DateTimeOffset now, string actor, CancellationToken cancellationToken)
    {
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({incidentId.ToString()}, 7))", cancellationToken).ConfigureAwait(false);

        var record = await db.Alerts.SingleOrDefaultAsync(a => a.SourceEventId == sourceEventId && a.ParticipationId == participationId && a.IncidentId == incidentId, cancellationToken)
            .ConfigureAwait(false);
        if (record is null)
        {
            db.PendingTexts.Add(new PendingTextRecord { EventId = eventId, IncidentId = incidentId, ParticipationId = participationId, SourceEventId = sourceEventId, Text = text, At = Truncate(now) });
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            return;
        }

        if (record.Type is not (AlertTypes.Sos or AlertTypes.CriticalFinding or AlertTypes.SubjectFound))
        {
            return; // only a critical action carries added text (FR-806 AC 3)
        }

        var report = await db.ReportTexts.SingleOrDefaultAsync(t => t.AlertId == record.Id, cancellationToken).ConfigureAwait(false);
        Attach(record, report, text, Truncate(now));
        await PersistAsync(record, LogEntryTypes.AlertTextAdded, actor, cancellationToken, logText: text).ConfigureAwait(false);
    }

    /// <summary>Adds one text where the alert's class says: Sensitive for <c>subject-found</c> (FR-809), else on the alert itself.</summary>
    private ReportTextRecord? Attach(AlertRecord record, ReportTextRecord? report, string text, DateTimeOffset at)
    {
        if (!string.Equals(record.Type, AlertTypes.SubjectFound, StringComparison.Ordinal))
        {
            record.AddedTextsJson = Append(record.AddedTextsJson, new AlertAddedText { Text = text, At = at });
            return report;
        }

        record.HasReportText = true;
        if (report is null)
        {
            report = new ReportTextRecord { AlertId = record.Id, Text = text };
            db.ReportTexts.Add(report);
        }
        else
        {
            report.AddedTextsJson = Append(report.AddedTextsJson, new AlertReportAddedText { Text = text, At = at });
        }

        return report;
    }

    private static string Append<T>(string? json, T item) => JsonSerializer.Serialize<List<T>>([.. Read<T>(json) ?? [], item], ContractJson.Options);

    internal static IReadOnlyList<T>? Read<T>(string? json) => json is null ? null : JsonSerializer.Deserialize<List<T>>(json, ContractJson.Options);

    public async Task<IReadOnlyList<Alert>> ResolveAsync(AlertSelector selector, string cause, string? actor, string? note, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(selector);
        var query = db.Alerts.Where(a => a.IncidentId == selector.IncidentId && a.State == AlertStates.Open);
        if (selector.Type is not null)
        {
            query = query.Where(a => a.Type == selector.Type);
        }

        if (selector.ParticipationId is { } participationId)
        {
            query = query.Where(a => a.ParticipationId == participationId);
        }

        if (selector.TeamId is { } teamId)
        {
            query = query.Where(a => a.TeamId == teamId);
        }

        if (selector.SourceEventId is { } sourceEventId)
        {
            query = query.Where(a => a.SourceEventId == sourceEventId);
        }

        var records = await query.OrderBy(a => a.RaisedAt).ThenBy(a => a.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        var resolved = new List<Alert>(records.Count);
        foreach (var record in records)
        {
            Resolve(record, cause, actor, note, now);
            await PersistAsync(record, LogEntryTypes.AlertResolved, actor ?? "system", cancellationToken).ConfigureAwait(false);
            resolved.Add(ToAlert(record));
        }

        return resolved;
    }

    public static void Resolve(AlertRecord record, string cause, string? actor, string? note, DateTimeOffset now)
    {
        record.State = AlertStates.Resolved;
        record.ResolutionCause = cause;
        record.ResolvedBy = actor;
        record.ResolvedAt = now;
        record.ResolutionNote = note;
    }

    /// <summary>Bumps the version, takes the stream sequence, queues the event, saves, and appends the log entry.</summary>
    public async Task PersistAsync(AlertRecord record, string logType, string actor, CancellationToken cancellationToken, string? logText = null)
    {
        var now = time.GetUtcNow();
        if (db.Entry(record).State != EntityState.Added)
        {
            record.Version++;
            record.ChangedBy = actor;
            record.ChangedAt = Truncate(now);
        }

        var seq = await OperationsSequence.NextAsync(db, record.IncidentId, cancellationToken).ConfigureAwait(false);
        db.AddToOutbox(UpdatedEvent(record, seq, record.ChangedAt), time);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await log.AppendAsync(db, LogDraft(record, logType, actor, logText), cancellationToken).ConfigureAwait(false);
        if (delivery is not null)
        {
            await delivery.OnChangedAsync(record, logType, now, cancellationToken).ConfigureAwait(false);
        }
    }

    internal static LogEntryDraft LogDraft(AlertRecord record, string logType, string actor, string? added = null)
    {
        // A subject-found alert is Sensitive in context: the log keeps only its id and level, never its type or text (ICD-004 section 1.18, ICD README rule 6).
        var subjectFound = string.Equals(record.Type, AlertTypes.SubjectFound, StringComparison.Ordinal);
        var refs = new List<LogRef> { new() { Kind = "alert", Id = record.Id } };
        if (record.ParticipationId is { } participationId && !subjectFound)
        {
            refs.Add(new LogRef { Kind = "participation", Id = participationId });
        }

        object data = (subjectFound, string.Equals(logType, LogEntryTypes.AlertResolved, StringComparison.Ordinal)) switch
        {
            (true, true) => new { alertId = record.Id, level = record.Level, cause = record.ResolutionCause },
            (true, false) => new { alertId = record.Id, level = record.Level },
            (false, true) => new { alertId = record.Id, type = record.Type, level = record.Level, cause = record.ResolutionCause },
            _ => new { alertId = record.Id, type = record.Type, level = record.Level },
        };
        // The resolution note or rejection reason is the entry's text (ICD-004 section 6), except for subject-found.
        var text = subjectFound ? null : string.Equals(logType, LogEntryTypes.AlertResolved, StringComparison.Ordinal) ? record.ResolutionNote : added;
        return new LogEntryDraft(record.IncidentId, actor, logType, refs, LogEntryDraft.DataOf(data), text);
    }

    internal static EventEnvelope UpdatedEvent(AlertRecord record, long seq, DateTimeOffset now) => new()
    {
        Id = Guid.NewGuid(),
        Type = EventType,
        Source = "operations",
        Time = now,
        IncidentId = record.IncidentId,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(ToAlert(record), ContractJson.Options),
    };

    internal static Alert ToAlert(AlertRecord r) => new()
    {
        AlertId = r.Id,
        IncidentId = r.IncidentId,
        Type = r.Type,
        Level = r.Level,
        State = r.State,
        RaisedAt = r.RaisedAt,
        ParticipationId = r.ParticipationId,
        TeamId = r.TeamId,
        TaskId = r.TaskId,
        Position = r.PositionLat is { } lat && r.PositionLon is { } lon ? new AlertPosition { Lat = lat, Lon = lon, HorizontalAccuracyM = r.PositionAccuracyM } : null,
        SourceEventId = r.SourceEventId,
        Text = r.Text,
        AddedTexts = Read<AlertAddedText>(r.AddedTextsJson),
        HasReportText = r.HasReportText ? true : null,
        Data = JsonDocument.Parse(r.DataJson).RootElement.Clone(),
        Acknowledgement = r.AcknowledgedBy is { } by && r.AcknowledgedAt is { } at ? new AlertAcknowledgement { By = by, At = at } : null,
        Resolution = r.ResolutionCause is { } cause && r.ResolvedAt is { } resolvedAt
            ? new AlertResolution { Cause = cause, By = r.ResolvedBy, At = resolvedAt, Note = r.ResolutionNote }
            : null,
        Version = r.Version,
    };

    private async Task<AlertRecord?> FindOpenCauseAsync(RaiseAlert request, CancellationToken cancellationToken)
    {
        if (request.SourceEventId is { } sourceEventId)
        {
            var bySource = await db.Alerts.SingleOrDefaultAsync(a => a.SourceEventId == sourceEventId, cancellationToken).ConfigureAwait(false);
            if (bySource is not null)
            {
                return bySource; // idempotent: a repeated priority event returns the original (ADR-0025 rule 9)
            }
        }

        if (!string.Equals(catalog.Find(request.Type)!.Level, AlertLevels.Warning, StringComparison.Ordinal))
        {
            return null;
        }

        if (request.ParticipationId is { } participationId)
        {
            return await db.Alerts.FirstOrDefaultAsync(a => a.IncidentId == request.IncidentId && a.Type == request.Type && a.ParticipationId == participationId && a.State == AlertStates.Open, cancellationToken).ConfigureAwait(false);
        }

        return request.TeamId is { } teamId
            ? await db.Alerts.FirstOrDefaultAsync(a => a.IncidentId == request.IncidentId && a.Type == request.Type && a.TeamId == teamId && a.ParticipationId == null && a.State == AlertStates.Open, cancellationToken).ConfigureAwait(false)
            : null;
    }

    private static string Truncate(string value, int max) => value.Length <= max ? value : value[..max];

    private static DateTimeOffset Truncate(DateTimeOffset value) => new(value.Ticks - (value.Ticks % TimeSpan.TicksPerMillisecond), value.Offset);
}
