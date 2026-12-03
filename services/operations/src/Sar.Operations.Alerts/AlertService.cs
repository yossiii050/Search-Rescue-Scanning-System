using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using Sar.Contracts;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;

namespace Sar.Operations.Alerts;

/// <summary>
/// The commands and reads of alerts (FR-802, FR-803, FR-808, FR-809, FR-810; ICD-004 section 1.18). Every command commits the alert, its stream sequence,
/// its <c>alert-upserted</c> event, and its log entry in one transaction.
/// </summary>
internal sealed class AlertService(AlertsDbContext db, IIncidentDirectory incidents, IAlertCatalog catalog, IEventLog log, TimeProvider time) : IAlertService, IAlertSnapshotSource
{
    private static readonly TimeSpan RecentlyResolved = TimeSpan.FromMinutes(10);

    public async Task<AlertInfo?> FindAsync(Guid alertId, AlertViewer viewer, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(viewer);
        var record = await db.Alerts.AsNoTracking().SingleOrDefaultAsync(a => a.Id == alertId, cancellationToken).ConfigureAwait(false);
        return record is null || !Visible(record, viewer) ? null : new AlertInfo(record.Id, record.IncidentId, record.Type);
    }

    public Task<AlertResult<Alert>> AcknowledgeAsync(Guid alertId, AcknowledgeAlertRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        return CommandAsync(alertId, request.ExpectedVersion, actor, record =>
        {
            if (!string.Equals(record.Level, AlertLevels.Critical, StringComparison.Ordinal))
            {
                return AlertResult.Rejected<Alert>(422, AlertReasonCodes.NotCritical);
            }

            return record.AcknowledgedBy is not null ? AlertResult.Rejected<Alert>(409, AlertReasonCodes.AlreadyAcknowledged) : null;
        }, (record, now) =>
        {
            record.AcknowledgedBy = actor;
            record.AcknowledgedAt = now;
            return LogEntryTypes.AlertAcknowledged;
        }, cancellationToken);
    }

    public Task<AlertResult<Alert>> HandleAsync(Guid alertId, HandleAlertRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim();
        if (note?.Length > 1000)
        {
            return Task.FromResult(AlertResult.Rejected<Alert>(400, AlertReasonCodes.SchemaInvalid));
        }

        return CommandAsync(alertId, request.ExpectedVersion, actor, record =>
            string.Equals(record.Level, AlertLevels.Warning, StringComparison.Ordinal) || string.Equals(record.Type, AlertTypes.CriticalFinding, StringComparison.Ordinal)
                ? null
                : AlertResult.Rejected<Alert>(422, AlertReasonCodes.NotHandleable), (record, now) =>
        {
            AlertEngine.Resolve(record, AlertCauses.Handled, actor, note, now);
            return LogEntryTypes.AlertResolved;
        }, cancellationToken);
    }

    public Task<AlertResult<Alert>> ResolveSosAsync(Guid alertId, ResolveSosRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var note = request.Note?.Trim();
        if (string.IsNullOrEmpty(note) || note.Length > 1000)
        {
            return Task.FromResult(AlertResult.Rejected<Alert>(400, AlertReasonCodes.SchemaInvalid)); // FR-808 AC 2: a note is mandatory
        }

        return CommandAsync(alertId, request.ExpectedVersion, actor,
            record => string.Equals(record.Type, AlertTypes.Sos, StringComparison.Ordinal) ? null : AlertResult.Rejected<Alert>(422, AlertReasonCodes.NotSos),
            (record, now) =>
            {
                AlertEngine.Resolve(record, AlertCauses.Resolved, actor, note, now);
                return LogEntryTypes.AlertResolved;
            }, cancellationToken);
    }

    public Task<AlertResult<Alert>> VerifyAsync(Guid alertId, VerifySubjectFoundRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var reason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim();
        if (!string.Equals(request.Decision, AlertCauses.Verified, StringComparison.Ordinal) && !string.Equals(request.Decision, AlertCauses.Rejected, StringComparison.Ordinal)
            || reason?.Length > 500)
        {
            return Task.FromResult(AlertResult.Rejected<Alert>(400, AlertReasonCodes.SchemaInvalid));
        }

        return CommandAsync(alertId, request.ExpectedVersion, actor, record =>
        {
            if (!string.Equals(record.Type, AlertTypes.SubjectFound, StringComparison.Ordinal))
            {
                return AlertResult.Rejected<Alert>(422, AlertReasonCodes.NotSubjectFound);
            }

            return reason is null && string.Equals(request.Decision, AlertCauses.Rejected, StringComparison.Ordinal)
                ? AlertResult.Rejected<Alert>(422, AlertReasonCodes.ReasonRequired) // FR-809 AC 3
                : null;
        }, (record, now) =>
        {
            AlertEngine.Resolve(record, request.Decision, actor, reason, now);
            return LogEntryTypes.AlertResolved;
        }, cancellationToken);
    }

    public async Task<AlertResult<AlertReportText>> GetReportTextAsync(Guid alertId, string reader, CancellationToken cancellationToken)
    {
        var record = await db.Alerts.AsNoTracking().SingleOrDefaultAsync(a => a.Id == alertId, cancellationToken).ConfigureAwait(false);
        if (record is not { HasReportText: true } || !string.Equals(record.Type, AlertTypes.SubjectFound, StringComparison.Ordinal))
        {
            return AlertResult.Rejected<AlertReportText>(404, AlertReasonCodes.NotFound);
        }

        var text = await db.ReportTexts.AsNoTracking().SingleOrDefaultAsync(t => t.AlertId == alertId, cancellationToken).ConfigureAwait(false);
        if (text is null)
        {
            return AlertResult.Rejected<AlertReportText>(404, AlertReasonCodes.NotFound);
        }

        // ADR-0022: every read of Sensitive text leaves an access record (who, when), outside the log's data.
        db.ReportReads.Add(new ReportReadRecord { Id = Guid.NewGuid(), AlertId = alertId, Reader = reader, At = time.GetUtcNow() });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return AlertResult.Ok(new AlertReportText { AlertId = alertId, Text = text.Text });
    }

    public async Task<AlertList> ListAsync(Guid incidentId, bool includeResolved, int limit, DateTimeOffset? beforeRaisedAt, AlertViewer viewer, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(viewer);
        var query = db.Alerts.AsNoTracking().Where(a => a.IncidentId == incidentId);
        if (!includeResolved)
        {
            query = query.Where(a => a.State == AlertStates.Open);
        }

        if (!viewer.MaySeeSubjectFound)
        {
            query = query.Where(a => a.Type != AlertTypes.SubjectFound);
        }

        if (beforeRaisedAt is { } before)
        {
            query = query.Where(a => a.RaisedAt < before);
        }

        var page = await query.OrderByDescending(a => a.RaisedAt).ThenByDescending(a => a.Id).Take(limit + 1).ToListAsync(cancellationToken).ConfigureAwait(false);
        var items = page.Take(limit).Select(AlertEngine.ToAlert).ToList();
        return new AlertList { Items = items, NextBeforeRaisedAt = page.Count > limit ? items[^1].RaisedAt : null };
    }

    public async Task<IReadOnlyDictionary<Guid, long>> CountUnacknowledgedCriticalAsync(IReadOnlyCollection<Guid> incidentIds, AlertViewer viewer, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(incidentIds);
        ArgumentNullException.ThrowIfNull(viewer);
        var query = UnacknowledgedCritical(viewer).Where(a => incidentIds.Contains(a.IncidentId));
        return await query.GroupBy(a => a.IncidentId).Select(g => new { g.Key, Count = (long)g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Count, cancellationToken).ConfigureAwait(false);
    }

    public async Task<IReadOnlyList<Guid>> IncidentsWithUnacknowledgedCriticalAsync(AlertViewer viewer, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(viewer);
        return await UnacknowledgedCritical(viewer).Select(a => a.IncidentId).Distinct().ToListAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task<IReadOnlyList<Alert>> GetAlertsAsync(Guid incidentId, AlertViewer viewer, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(viewer);
        var since = time.GetUtcNow() - RecentlyResolved;
        var query = db.Alerts.AsNoTracking().Where(a => a.IncidentId == incidentId && (a.State == AlertStates.Open || a.ResolvedAt >= since));
        if (!viewer.MaySeeSubjectFound)
        {
            query = query.Where(a => a.Type != AlertTypes.SubjectFound);
        }

        var records = await query.OrderBy(a => a.RaisedAt).ThenBy(a => a.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        return [.. records.Select(AlertEngine.ToAlert)];
    }

    private IQueryable<AlertRecord> UnacknowledgedCritical(AlertViewer viewer)
    {
        var query = db.Alerts.AsNoTracking().Where(a => a.State == AlertStates.Open && a.Level == AlertLevels.Critical && a.AcknowledgedBy == null);
        return viewer.MaySeeSubjectFound ? query : query.Where(a => a.Type != AlertTypes.SubjectFound);
    }

    private static bool Visible(AlertRecord record, AlertViewer viewer) =>
        viewer.MaySeeSubjectFound || !string.Equals(record.Type, AlertTypes.SubjectFound, StringComparison.Ordinal);

    /// <summary>The shared shape of the commands: state checks, the type's own checks, the version check, then the change and its event in one transaction.</summary>
    private async Task<AlertResult<Alert>> CommandAsync(
        Guid alertId,
        long expectedVersion,
        string actor,
        Func<AlertRecord, AlertResult<Alert>?> check,
        Func<AlertRecord, DateTimeOffset, string> apply,
        CancellationToken cancellationToken)
    {
        var record = await db.Alerts.SingleOrDefaultAsync(a => a.Id == alertId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return AlertResult.Rejected<Alert>(404, AlertReasonCodes.NotFound);
        }

        if (!string.Equals(record.State, AlertStates.Open, StringComparison.Ordinal))
        {
            return AlertResult.Rejected<Alert>(422, AlertReasonCodes.NotOpen);
        }

        var incident = await incidents.FindAsync(record.IncidentId, cancellationToken).ConfigureAwait(false);
        if (incident is not { State: "open" })
        {
            return AlertResult.Rejected<Alert>(422, AlertReasonCodes.IncidentNotOpen);
        }

        if (check(record) is { } rejection)
        {
            return rejection;
        }

        if (record.Version != expectedVersion)
        {
            return AlertResult.VersionConflict<Alert>(Conflict(record)); // FR-709
        }

        var now = time.GetUtcNow();
        var logType = apply(record, now);
        var engine = new AlertEngine(db, catalog, log, time);
        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
            await engine.PersistAsync(record, logType, actor, cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            var current = await db.Alerts.AsNoTracking().SingleAsync(a => a.Id == alertId, cancellationToken).ConfigureAwait(false);
            return AlertResult.VersionConflict<Alert>(Conflict(current));
        }

        return AlertResult.Ok(AlertEngine.ToAlert(record));
    }

    private static VersionConflictData Conflict(AlertRecord r) => new() { CurrentVersion = r.Version, ChangedAt = r.ChangedAt, ChangedBy = r.ChangedBy };
}

/// <summary>The public <see cref="IAlerts"/> of the module: it opens an Alerts context on the caller's connection and transaction.</summary>
internal sealed class AlertsApi(IAlertCatalog catalog, IEventLog log, TimeProvider time) : IAlerts, IIncidentCloseHook
{
    public async Task<RaiseAlertResult> RaiseAsync(DbContext unitOfWork, RaiseAlert request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(unitOfWork);
        await using var context = AlertsUnit.Open(unitOfWork);
        return await new AlertEngine(context, catalog, log, time).RaiseAsync(request, cancellationToken).ConfigureAwait(false);
    }

    public async Task<IReadOnlyList<Alert>> ResolveAsync(DbContext unitOfWork, AlertSelector selector, string cause, string? actor, string? note, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(unitOfWork);
        await using var context = AlertsUnit.Open(unitOfWork);
        return await new AlertEngine(context, catalog, log, time).ResolveAsync(selector, cause, actor, note, now, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>ADR-0025 rule 3: closing the incident resolves its open alerts with cause <c>incident-closed</c>, in the close transaction.</summary>
    public async Task OnClosedAsync(DbContext unitOfWork, Guid incidentId, string actor, DateTimeOffset now, CancellationToken cancellationToken) =>
        await ResolveAsync(unitOfWork, new AlertSelector(incidentId), AlertCauses.IncidentClosed, actor, null, now, cancellationToken).ConfigureAwait(false);
}

internal static class AlertsUnit
{
    /// <summary>An Alerts context on the connection and transaction of another module's unit of work.</summary>
    public static AlertsDbContext Open(DbContext unitOfWork)
    {
        var transaction = unitOfWork.Database.CurrentTransaction
            ?? throw new InvalidOperationException("The Alerts change runs inside the transaction of the other module's change.");
        var context = new AlertsDbContext(new DbContextOptionsBuilder<AlertsDbContext>()
            .UseNpgsql((NpgsqlConnection)unitOfWork.Database.GetDbConnection(), o => o.MigrationsHistoryTable("__ef_migrations", AlertsDbContext.Schema))
            .Options);
        context.Database.UseTransaction(transaction.GetDbTransaction());
        return context;
    }
}
