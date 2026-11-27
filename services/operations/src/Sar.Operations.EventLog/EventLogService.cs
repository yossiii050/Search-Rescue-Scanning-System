using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Messaging.Outbox;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.EventLog;

/// <summary>
/// The Event Log module (ADR-0021): appends entries inside the caller's transaction, serves the paged and filtered read API, and records manual
/// entries and corrections. No code path updates or deletes an entry.
/// </summary>
internal sealed class EventLogService(EventLogDbContext db, IIncidentDirectory incidents, TimeProvider time) : IEventLogService
{
    public const string AppendedEventType = "sar.operations.log-entry-appended.v1";
    private const string OpenState = "open";

    internal static async Task<LogEntry> AppendInTransactionAsync(DbContext unitOfWork, LogEntryDraft draft, TimeProvider time, CancellationToken cancellationToken)
    {
        var transaction = unitOfWork.Database.CurrentTransaction
            ?? throw new InvalidOperationException("A log entry must be appended inside the transaction of the change it records (ADR-0021 rule 2).");

        if (unitOfWork is EventLogDbContext own)
        {
            return await AppendCoreAsync(own, draft, time, cancellationToken).ConfigureAwait(false);
        }

        // Another module's unit of work: use the same connection and transaction, so the entry commits or rolls back with the change.
        await using var context = new EventLogDbContext(new DbContextOptionsBuilder<EventLogDbContext>()
            .UseNpgsql((NpgsqlConnection)unitOfWork.Database.GetDbConnection(), o => o.MigrationsHistoryTable("__ef_migrations", EventLogDbContext.Schema))
            .Options);
        await context.Database.UseTransactionAsync(transaction.GetDbTransaction(), cancellationToken).ConfigureAwait(false);
        return await AppendCoreAsync(context, draft, time, cancellationToken).ConfigureAwait(false);
    }

    private static async Task<LogEntry> AppendCoreAsync(EventLogDbContext context, LogEntryDraft draft, TimeProvider time, CancellationToken cancellationToken)
    {
        if (draft.Data.ValueKind != JsonValueKind.Object || string.IsNullOrWhiteSpace(draft.Type) || string.IsNullOrWhiteSpace(draft.Actor))
        {
            throw new ArgumentException("A log entry needs an actor, a type, and an object as data.", nameof(draft));
        }

        var now = Truncate(time.GetUtcNow());
        // The stream sequence first, then the log counter: the same lock order as the callers (stream, then log), so writers never deadlock.
        var streamSeq = await OperationsSequence.NextAsync(context, draft.IncidentId, cancellationToken).ConfigureAwait(false);
        var logSeq = (await context.Database
            .SqlQuery<long>($"""
                INSERT INTO eventlog.counters (incident_id, last_seq) VALUES ({draft.IncidentId}, 1)
                ON CONFLICT (incident_id) DO UPDATE SET last_seq = eventlog.counters.last_seq + 1
                RETURNING last_seq AS "Value"
                """)
            .ToListAsync(cancellationToken).ConfigureAwait(false)).Single();

        var entry = new LogEntry
        {
            EntryId = Guid.NewGuid(),
            IncidentId = draft.IncidentId,
            LogSeq = logSeq,
            ServerTime = now,
            Actor = draft.Actor,
            Type = draft.Type,
            Refs = draft.Refs,
            Data = draft.Data,
            Text = draft.Text,
            Location = draft.Location,
            CorrectsEntryId = draft.CorrectsEntryId,
        };
        context.Entries.Add(ToRow(entry));
        context.AddToOutbox(
            new EventEnvelope
            {
                Id = Guid.NewGuid(),
                Type = AppendedEventType,
                Source = "operations",
                Time = now,
                IncidentId = draft.IncidentId,
                StreamSeq = streamSeq,
                Data = JsonSerializer.SerializeToElement(entry, ContractJson.Options),
            },
            time);
        await context.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return entry;
    }

    public async Task<LogResult<LogPage>> GetPageAsync(Guid incidentId, LogQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        if (await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false) is null)
        {
            return LogResult.Rejected<LogPage>(404, EventLogReasonCodes.IncidentNotFound);
        }

        var rows = db.Entries.AsNoTracking().Where(e => e.IncidentId == incidentId);
        if (query.Types.Count > 0)
        {
            var types = query.Types.ToArray();
            rows = rows.Where(e => types.Contains(e.Type));
        }

        if (!string.IsNullOrEmpty(query.Actor))
        {
            rows = rows.Where(e => e.Actor == query.Actor);
        }

        if (query.From is { } from)
        {
            rows = rows.Where(e => e.ServerTime >= from);
        }

        if (query.To is { } to)
        {
            rows = rows.Where(e => e.ServerTime < to);
        }

        if (query.BeforeSeq is { } before)
        {
            rows = rows.Where(e => e.LogSeq < before);
        }

        var page = await rows.OrderByDescending(e => e.LogSeq).Take(query.Limit + 1).ToListAsync(cancellationToken).ConfigureAwait(false);
        var items = page.Take(query.Limit).Select(ToEntry).ToList();
        return LogResult.Ok(new LogPage { Items = items, NextBeforeSeq = page.Count > query.Limit ? items[^1].LogSeq : null });
    }

    public async Task<LogResult<LogEntry>> AddManualAsync(Guid incidentId, CreateLogEntryRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var text = request.Text?.Trim();
        if (string.IsNullOrEmpty(text) || text.Length > 4000 || !ValidLocation(request.Location) || (request.Ref is not null && (string.IsNullOrWhiteSpace(request.Ref.Kind) || request.Ref.Id == Guid.Empty)))
        {
            return LogResult.Rejected<LogEntry>(400, EventLogReasonCodes.SchemaInvalid);
        }

        var draft = new LogEntryDraft(
            incidentId, actor, LogEntryTypes.ManualEntry, request.Ref is null ? [] : [request.Ref], LogEntryDraft.EmptyData, text, request.Location);
        return await WriteAsync(incidentId, request.RequestId, draft, cancellationToken).ConfigureAwait(false);
    }

    public async Task<LogResult<LogEntry>> CorrectAsync(Guid incidentId, Guid entryId, CorrectLogEntryRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var text = request.Text?.Trim();
        if (string.IsNullOrEmpty(text) || text.Length > 4000)
        {
            return LogResult.Rejected<LogEntry>(400, EventLogReasonCodes.SchemaInvalid);
        }

        var original = await db.Entries.AsNoTracking().SingleOrDefaultAsync(e => e.EntryId == entryId && e.IncidentId == incidentId, cancellationToken).ConfigureAwait(false);
        if (original is null)
        {
            // An incident that does not exist has no entry either; the entry is what the caller addressed.
            return LogResult.Rejected<LogEntry>(404, EventLogReasonCodes.EntryNotFound);
        }

        var draft = new LogEntryDraft(
            incidentId, actor, LogEntryTypes.Correction, ToEntry(original).Refs, LogEntryDraft.EmptyData, text, null, entryId);
        return await WriteAsync(incidentId, request.RequestId, draft, cancellationToken).ConfigureAwait(false);
    }

    private async Task<LogResult<LogEntry>> WriteAsync(Guid incidentId, Guid requestId, LogEntryDraft draft, CancellationToken cancellationToken)
    {
        var incident = await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return LogResult.Rejected<LogEntry>(404, EventLogReasonCodes.IncidentNotFound);
        }

        // A repeated request returns the original entry, even after the incident was closed meanwhile.
        if (await FindByRequestAsync(requestId, cancellationToken).ConfigureAwait(false) is { } existing)
        {
            return LogResult.Ok(existing, 201);
        }

        if (!string.Equals(incident.State, OpenState, StringComparison.Ordinal))
        {
            return LogResult.Rejected<LogEntry>(422, EventLogReasonCodes.IncidentNotOpen); // FR-214 AC 1
        }

        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
            var entry = await AppendCoreAsync(db, draft, time, cancellationToken).ConfigureAwait(false);
            db.Set<LogRequestRow>().Add(new LogRequestRow { RequestId = requestId, EntryId = entry.EntryId });
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            return LogResult.Ok(entry, 201);
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            // The same request arrived twice at once: the other one won; return its entry.
            db.ChangeTracker.Clear();
            return LogResult.Ok((await FindByRequestAsync(requestId, cancellationToken).ConfigureAwait(false))!, 201);
        }
    }

    private async Task<LogEntry?> FindByRequestAsync(Guid requestId, CancellationToken cancellationToken)
    {
        var row = await db.Entries.AsNoTracking()
            .Join(db.Set<LogRequestRow>().Where(r => r.RequestId == requestId), e => e.EntryId, r => r.EntryId, (e, _) => e)
            .SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        return row is null ? null : ToEntry(row);
    }

    private static bool ValidLocation(LatLon? location) =>
        location is null || (double.IsFinite(location.Lat) && double.IsFinite(location.Lon) && location.Lat is >= -90 and <= 90 && location.Lon is >= -180 and <= 180);

    private static LogEntryRow ToRow(LogEntry entry) => new()
    {
        EntryId = entry.EntryId,
        IncidentId = entry.IncidentId,
        LogSeq = entry.LogSeq,
        ServerTime = entry.ServerTime,
        Actor = entry.Actor,
        Type = entry.Type,
        RefsJson = JsonSerializer.Serialize(entry.Refs, ContractJson.Options),
        DataJson = entry.Data.GetRawText(),
        Text = entry.Text,
        LocationLat = entry.Location?.Lat,
        LocationLon = entry.Location?.Lon,
        CorrectsEntryId = entry.CorrectsEntryId,
    };

    private static LogEntry ToEntry(LogEntryRow row) => new()
    {
        EntryId = row.EntryId,
        IncidentId = row.IncidentId,
        LogSeq = row.LogSeq,
        ServerTime = row.ServerTime,
        Actor = row.Actor,
        Type = row.Type,
        Refs = JsonSerializer.Deserialize<List<LogRef>>(row.RefsJson, ContractJson.Options) ?? [],
        Data = JsonDocument.Parse(row.DataJson).RootElement.Clone(),
        Text = row.Text,
        Location = row.LocationLat is { } lat && row.LocationLon is { } lon ? new LatLon { Lat = lat, Lon = lon } : null,
        CorrectsEntryId = row.CorrectsEntryId,
    };

    private static DateTimeOffset Truncate(DateTimeOffset value) =>
        new(value.UtcTicks - (value.UtcTicks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
}

/// <summary>
/// The public append interface (<see cref="IEventLog"/>). It has no dependency on other modules, so the modules that record
/// (Incident, Participation, ...) can depend on it without a cycle with <see cref="EventLogService"/>, which looks incidents up.
/// </summary>
internal sealed class EventLogAppender(TimeProvider time) : IEventLog
{
    public Task<LogEntry> AppendAsync(DbContext unitOfWork, LogEntryDraft draft, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(unitOfWork);
        ArgumentNullException.ThrowIfNull(draft);
        return EventLogService.AppendInTransactionAsync(unitOfWork, draft, time, cancellationToken);
    }
}
