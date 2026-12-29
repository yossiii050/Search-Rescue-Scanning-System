using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Messaging.Outbox;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;
using Sar.Operations.Participation.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Incident;

/// <summary>
/// Opens incidents (FR-201 subset) and serves their summary. The incident, its stream sequence, and its
/// <c>incident-updated</c> event are committed in one transaction (ADR-0003 rule 2, ICD-004 section 1.2).
/// </summary>
internal sealed partial class IncidentService(IncidentDbContext db, IOptions<IncidentOptions> options, IEventLog log, IParticipationAccountability participations, IEnumerable<IIncidentEndSearchHook> endSearchHooks, IEnumerable<IIncidentCloseHook> closeHooks, IEnumerable<IIncidentDisconnectHook> disconnectHooks, TimeProvider time) : IIncidentService, IIncidentDirectory
{
    public const string EventType = "sar.operations.incident-updated.v1";
    private const string OpenState = "open";
    private const string PrimaryType = "ipp";
    private const string DefaultType = "other";
    private const string DefaultSensitivity = "standard";
    private readonly IncidentOptions _options = options.Value;

    public string DefaultMode => _options.DefaultMode;

    public async Task<OpenIncidentResult> OpenAsync(OpenIncidentRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        // FR-201 AC 2: name and reference point are required (the generated model already rejects their absence).
        var name = request.Name?.Trim();
        if (string.IsNullOrEmpty(name) || name.Length > 200 || request.PrimaryReferencePoint is null
            || !double.IsFinite(request.PrimaryReferencePoint.Lat) || !double.IsFinite(request.PrimaryReferencePoint.Lon)
            || request.PrimaryReferencePoint.Lat is < -90 or > 90 || request.PrimaryReferencePoint.Lon is < -180 or > 180)
        {
            return OpenIncidentResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
        }

        // FR-202 AC 1: the deployment decides which modes are allowed (v1: exercise only).
        var mode = request.Mode ?? _options.DefaultMode;
        if (!_options.AllowedModes.Contains(mode, StringComparer.Ordinal))
        {
            return OpenIncidentResult.Rejected(422, IncidentReasonCodes.ModeNotAllowed);
        }

        // FR-203: type and sensitivity are catalog codes (defaults `other` and `standard`).
        var type = request.Type ?? DefaultType;
        var sensitivity = request.Sensitivity ?? DefaultSensitivity;
        if (!_options.Catalogs.IncidentTypes.Contains(type, StringComparer.Ordinal))
        {
            return OpenIncidentResult.Rejected(422, IncidentReasonCodes.CatalogUnknownCode, new CatalogUnknownCodeData { Field = "type", Value = type });
        }

        if (!_options.Catalogs.SensitivityLevels.Contains(sensitivity, StringComparer.Ordinal))
        {
            return OpenIncidentResult.Rejected(422, IncidentReasonCodes.CatalogUnknownCode, new CatalogUnknownCodeData { Field = "sensitivity", Value = sensitivity });
        }

        var now = Truncate(time.GetUtcNow());
        var record = new IncidentRecord
        {
            Type = type,
            Sensitivity = sensitivity,
            Id = Guid.NewGuid(),
            Name = name,
            Mode = mode,
            State = OpenState,
            ReferenceLat = request.PrimaryReferencePoint.Lat,
            ReferenceLon = request.PrimaryReferencePoint.Lon,
            SearchRadiusM = _options.DefaultSearchRadiusM,
            Settings = DefaultSettings(),
            OpenedAt = now,
            ChangedAt = now,
            Version = 1,
        };

        // ICD-004 section 1.2 step 2: optional initial coverage settings over the deployment defaults; the history starts at openedAt.
        var initial = CoverageSettingsRules.Merge(CoverageSettingsRules.Defaults(_options.Coverage), request.CoverageSettings);
        if (CoverageSettingsRules.FindViolation(initial, _options.Coverage, record.Settings.LowAccuracyThresholdM) is { } field)
        {
            return OpenIncidentResult.SettingOutOfRange(field);
        }

        record.CoverageSettingsHistory = [initial.ToEntry(now)];

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        var seq = await OperationsSequence.NextAsync(db, record.Id, cancellationToken).ConfigureAwait(false);
        db.Incidents.Add(record);
        db.AddToOutbox(UpdatedEvent(record, seq, now), time);

        // FR-205 AC 2: opening creates the primary reference point, type `ipp`; its event follows the incident's.
        var primary = new ReferencePointRecord
        {
            Id = Guid.NewGuid(),
            IncidentId = record.Id,
            Type = PrimaryType,
            Lat = record.ReferenceLat,
            Lon = record.ReferenceLon,
            IsPrimary = true,
            ChangedAt = now,
            ChangedBy = actor,
            Version = 1,
        };
        db.ReferencePoints.Add(primary);
        db.AddToOutbox(ReferencePointEvent(primary, await OperationsSequence.NextAsync(db, record.Id, cancellationToken).ConfigureAwait(false), now), time);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);

        // FR-201 AC 4: the opening is recorded in the same transaction (ADR-0021 rule 2).
        await log.AppendAsync(
            db,
            new LogEntryDraft(
                record.Id, actor, LogEntryTypes.IncidentOpened, [new LogRef { Kind = "incident", Id = record.Id }, new LogRef { Kind = "reference-point", Id = primary.Id }],
                LogEntryDraft.DataOf(new { name = record.Name, mode = record.Mode, type = record.Type, sensitivity = record.Sensitivity, radiusM = record.SearchRadiusM })),
            cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);

        return OpenIncidentResult.Created(ToSummary(record));
    }

    public async Task<ChangeCoverageSettingsResult> ChangeCoverageSettingsAsync(
        Guid incidentId, ChangeCoverageSettingsRequest request, string changedBy, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var record = await db.Incidents.SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return ChangeCoverageSettingsResult.Rejected(404, IncidentReasonCodes.NotFound);
        }

        // ADR-0015 rules 2 and 3: a stale version is a conflict that says what changed, by whom, and when.
        if (record.Version != request.ExpectedVersion)
        {
            return ChangeCoverageSettingsResult.VersionConflict(Conflict(record));
        }

        if (!string.Equals(record.State, OpenState, StringComparison.Ordinal))
        {
            return ChangeCoverageSettingsResult.Rejected(422, IncidentReasonCodes.NotOpen);
        }

        var history = EffectiveHistory(record);
        var merged = CoverageSettingsRules.Merge(CoverageValues.From(history[^1]), request.Settings);
        if (CoverageSettingsRules.FindViolation(merged, _options.Coverage, record.Settings.LowAccuracyThresholdM) is { } field)
        {
            return ChangeCoverageSettingsResult.SettingOutOfRange(field);
        }

        // Append-only: earlier entries are never edited. effectiveFrom is the commit time, kept strictly ascending.
        var now = Truncate(time.GetUtcNow());
        var effectiveFrom = now > history[^1].EffectiveFrom ? now : history[^1].EffectiveFrom.AddMilliseconds(1);
        record.CoverageSettingsHistory = [.. history, merged.ToEntry(effectiveFrom)];
        record.ChangedAt = now;
        record.ChangedBy = changedBy;
        record.Version++;

        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
            var seq = await OperationsSequence.NextAsync(db, record.Id, cancellationToken).ConfigureAwait(false);
            db.AddToOutbox(UpdatedEvent(record, seq, now, history: record.CoverageSettingsHistory), time);
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await log.AppendAsync(
                db,
                new LogEntryDraft(record.Id, changedBy, LogEntryTypes.CoverageSettingsChanged, [new LogRef { Kind = "incident", Id = record.Id }], LogEntryDraft.ChangesData(CoverageChanges(history[^1], record.CoverageSettingsHistory[^1]))),
                cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            // Another writer changed it between the read and the commit: report the current state as the conflict.
            db.ChangeTracker.Clear();
            var current = await db.Incidents.AsNoTracking().SingleAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
            return ChangeCoverageSettingsResult.VersionConflict(Conflict(current));
        }

        return ChangeCoverageSettingsResult.Ok(ToSummary(record));
    }

    public Catalogs GetCatalogs()
    {
        var c = _options.Catalogs;
        return new Catalogs
        {
            IncidentTypes = c.IncidentTypes,
            SensitivityLevels = c.SensitivityLevels,
            ReferencePointTypes = c.ReferencePointTypes,
            ReferencePointConfidences = c.ReferencePointConfidences,
            SubjectOutcomes = c.SubjectOutcomes,
            IncidentOutcomes = c.IncidentOutcomes,
            LogEntryTypes = [],
            SearchArea = new SearchAreaLimits { DefaultRadiusM = _options.DefaultSearchRadiusM, MinRadiusM = c.MinRadiusM, MaxRadiusM = c.MaxRadiusM },
            TaskTypes = c.TaskTypes,
            TaskSweepWidthM = new TaskSweepWidthLimits { MinM = _options.Coverage.SweepWidthM.Min, MaxM = _options.Coverage.SweepWidthM.Max },
        };
    }

    public async Task<IncidentListResult?> ListAsync(string? state, string? cursor, int limit, CancellationToken cancellationToken)
    {
        var rows = db.Incidents.AsNoTracking().AsQueryable();
        if (state is not null)
        {
            rows = rows.Where(i => i.State == state);
        }

        if (cursor is not null)
        {
            if (!TryDecodeCursor(cursor, out var openedAt, out var id))
            {
                return null;
            }

            rows = rows.Where(i => i.OpenedAt < openedAt || (i.OpenedAt == openedAt && i.Id.CompareTo(id) < 0));
        }

        var page = await rows.OrderByDescending(i => i.OpenedAt).ThenByDescending(i => i.Id).Take(limit + 1).ToListAsync(cancellationToken).ConfigureAwait(false);
        var items = page.Take(limit).Select(ToListItem).ToList();
        return new IncidentListResult(items, page.Count > limit ? EncodeCursor(page[limit - 1]) : null);
    }

    public async Task<IncidentListItem?> GetAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var record = await db.Incidents.AsNoTracking().SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        return record is null ? null : ToListItem(record);
    }

    public async Task<IncidentChangeResult> EditAsync(Guid incidentId, EditIncidentRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var record = await db.Incidents.SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return IncidentChangeResult.Rejected(404, IncidentReasonCodes.NotFound);
        }

        var name = request.Name?.Trim();
        if (request.Name is not null && (string.IsNullOrEmpty(name) || name.Length > 200))
        {
            return IncidentChangeResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
        }

        if (record.Version != request.ExpectedVersion)
        {
            return IncidentChangeResult.VersionConflict(Conflict(record));
        }

        if (!string.Equals(record.State, OpenState, StringComparison.Ordinal))
        {
            return IncidentChangeResult.Rejected(422, IncidentReasonCodes.NotOpen);
        }

        if (request.Type is not null && !_options.Catalogs.IncidentTypes.Contains(request.Type, StringComparer.Ordinal))
        {
            return IncidentChangeResult.CodeUnknown("type", request.Type);
        }

        if (request.Sensitivity is not null && !_options.Catalogs.SensitivityLevels.Contains(request.Sensitivity, StringComparer.Ordinal))
        {
            return IncidentChangeResult.CodeUnknown("sensitivity", request.Sensitivity);
        }

        var changes = new List<(string Field, object? Old, object? New)>();
        if (name is not null && name != record.Name)
        {
            changes.Add(("name", record.Name, name));
            record.Name = name;
        }

        if (request.Type is not null && request.Type != record.Type)
        {
            changes.Add(("type", record.Type, request.Type));
            record.Type = request.Type;
        }

        if (request.Sensitivity is not null && request.Sensitivity != record.Sensitivity)
        {
            changes.Add(("sensitivity", record.Sensitivity, request.Sensitivity));
            record.Sensitivity = request.Sensitivity;
        }

        if (changes.Count == 0)
        {
            return IncidentChangeResult.Ok(ToSummary(record)); // nothing changed: no new version, no event, no entry
        }

        return await CommitChangeAsync(record, actor, LogEntryTypes.IncidentDetailsChanged, changes, cancellationToken).ConfigureAwait(false);
    }

    public async Task<IncidentChangeResult> ChangeSearchAreaAsync(Guid incidentId, ChangeSearchAreaRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var record = await db.Incidents.SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return IncidentChangeResult.Rejected(404, IncidentReasonCodes.NotFound);
        }

        if (request.Shape is null)
        {
            return IncidentChangeResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
        }

        if (record.Version != request.ExpectedVersion)
        {
            return IncidentChangeResult.VersionConflict(Conflict(record));
        }

        if (!string.Equals(record.State, OpenState, StringComparison.Ordinal))
        {
            return IncidentChangeResult.Rejected(422, IncidentReasonCodes.NotOpen);
        }

        // FR-207 AC 4: other shapes are an extension point; the MVP supports the circle.
        if (!string.Equals(request.Shape.Type, "circle", StringComparison.Ordinal))
        {
            return IncidentChangeResult.Rejected(422, IncidentReasonCodes.SearchAreaShapeNotSupported);
        }

        var radius = request.Shape.RadiusM;
        if (radius is not { } r || !double.IsFinite(r) || r < _options.Catalogs.MinRadiusM || r > _options.Catalogs.MaxRadiusM)
        {
            return IncidentChangeResult.Rejected(422, IncidentReasonCodes.SearchAreaOutOfRange);
        }

        if (r == record.SearchRadiusM)
        {
            return IncidentChangeResult.Ok(ToSummary(record));
        }

        var old = record.SearchRadiusM;
        record.SearchRadiusM = r;
        return await CommitChangeAsync(record, actor, LogEntryTypes.SearchAreaChanged, [("radiusM", old, r)], cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Increments the version and commits the change, its stream sequence, its <c>incident-updated</c> event, and its log entry in one transaction.</summary>
    private async Task<IncidentChangeResult> CommitChangeAsync(
        IncidentRecord record, string actor, string logType, IReadOnlyList<(string Field, object? Old, object? New)> changes, CancellationToken cancellationToken, bool endSearch = false, bool disconnect = false)
    {
        var now = Truncate(time.GetUtcNow());
        record.ChangedAt = now;
        record.ChangedBy = actor;
        record.Version++;
        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
            var seq = await OperationsSequence.NextAsync(db, record.Id, cancellationToken).ConfigureAwait(false);
            db.AddToOutbox(UpdatedEvent(record, seq, now), time);
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            if (endSearch)
            {
                // FR-211 AC 1: modules act in the same transaction (the Tasking module closes or suspends every task).
                foreach (var hook in endSearchHooks)
                {
                    await hook.OnSearchEndedAsync(db, record.Id, actor, now, cancellationToken).ConfigureAwait(false);
                }
            }

            if (disconnect)
            {
                // FR-1008: the field learns of it in the same transaction.
                foreach (var hook in disconnectHooks)
                {
                    await hook.OnDisconnectedAsync(db, record.Id, actor, now, cancellationToken).ConfigureAwait(false);
                }
            }

            await log.AppendAsync(
                db,
                new LogEntryDraft(record.Id, actor, logType, [new LogRef { Kind = "incident", Id = record.Id }], LogEntryDraft.ChangesData([.. changes])),
                cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            var current = await db.Incidents.AsNoTracking().SingleAsync(i => i.Id == record.Id, cancellationToken).ConfigureAwait(false);
            return IncidentChangeResult.VersionConflict(Conflict(current));
        }

        return IncidentChangeResult.Ok(ToSummary(record));
    }

    private static string EncodeCursor(IncidentRecord last) =>
        Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes($"{last.OpenedAt.UtcTicks}|{last.Id:N}"));

    private static bool TryDecodeCursor(string cursor, out DateTimeOffset openedAt, out Guid id)
    {
        openedAt = default;
        id = default;
        try
        {
            var parts = System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(cursor)).Split('|');
            if (parts.Length != 2 || !long.TryParse(parts[0], System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var ticks) || !Guid.TryParseExact(parts[1], "N", out id))
            {
                return false;
            }

            openedAt = new DateTimeOffset(ticks, TimeSpan.Zero);
            return true;
        }
        catch (Exception error) when (error is FormatException or ArgumentOutOfRangeException)
        {
            return false;
        }
    }

    private static IncidentListItem ToListItem(IncidentRecord r) => new()
    {
        Incident = ToSummary(r),
        OpenedAt = r.OpenedAt,
        ClosedAt = r.ClosedAt,
        Outcome = r.Outcome,
        ActiveParticipantCount = 0,
    };

    /// <summary>The changed coverage setting fields between two history entries (old and new values).</summary>
    private static (string Field, object? Old, object? New)[] CoverageChanges(CoverageSettingsEntry before, CoverageSettingsEntry after)
    {
        var changes = new List<(string, object?, object?)>();
        void Add(string field, double a, double b)
        {
            if (a != b)
            {
                changes.Add((field, a, b));
            }
        }

        Add("sweepWidthM", before.SweepWidthM, after.SweepWidthM);
        Add("rejectionAccuracyM", before.RejectionAccuracyM, after.RejectionAccuracyM);
        Add("onFootSpeedThresholdKmh", before.OnFootSpeedThresholdKmh, after.OnFootSpeedThresholdKmh);
        Add("maxPlausibleSpeedKmh", before.MaxPlausibleSpeedKmh, after.MaxPlausibleSpeedKmh);
        Add("gapTimeSec", before.GapTimeSec, after.GapTimeSec);
        Add("gapDistanceM", before.GapDistanceM, after.GapDistanceM);
        return [.. changes];
    }

    public async Task<IncidentSummary?> GetSummaryAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var record = await db.Incidents.AsNoTracking().SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        return record is null ? null : ToSummary(record);
    }

    public async Task<IncidentInfo?> FindByReferencePointAsync(Guid referencePointId, CancellationToken cancellationToken)
    {
        var incidentId = await db.ReferencePoints.AsNoTracking().Where(r => r.Id == referencePointId).Select(r => (Guid?)r.IncidentId).SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        return incidentId is { } id ? await FindAsync(id, cancellationToken).ConfigureAwait(false) : null;
    }

    public async Task<IncidentInfo?> FindAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var record = await db.Incidents.AsNoTracking().SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        return record is null
            ? null
            : new IncidentInfo(record.Id, record.Mode, record.State, record.Settings, record.SearchEndedAt is not null,
                record.CoverageSettingsHistory.Count > 0 ? record.CoverageSettingsHistory[^1].SweepWidthM : _options.Coverage.SweepWidthM.Default,
                record.ReferenceLat, record.ReferenceLon, record.SearchRadiusM, record.DisconnectedAt is not null);
    }

    private IncidentTelemetrySettings DefaultSettings() => new()
    {
        SamplingIntervalSec = _options.SamplingIntervalSec,
        UploadIntervalSec = _options.UploadIntervalSec,
        NoCommsAfterSec = _options.UploadIntervalSec * _options.NoCommsUploadMultiple,
        LostContactAfterSec = _options.LostContactAfterSec,
        LowAccuracyThresholdM = _options.LowAccuracyThresholdM,
        LowBatteryPct = _options.LowBatteryPct,
        CriticalBatteryPct = _options.CriticalBatteryPct,
    };

    /// <summary>The settings history of an incident; incidents stored before the column existed read as the deployment defaults at <c>OpenedAt</c>.</summary>
    private List<CoverageSettingsEntry> EffectiveHistory(IncidentRecord record) =>
        record.CoverageSettingsHistory.Count > 0
            ? record.CoverageSettingsHistory
            : [CoverageSettingsRules.Defaults(_options.Coverage).ToEntry(record.OpenedAt)];

    private static VersionConflictData Conflict(IncidentRecord r) => new()
    {
        CurrentVersion = r.Version,
        ChangedAt = r.ChangedAt,
        ChangedBy = r.ChangedBy,
    };

    private EventEnvelope UpdatedEvent(IncidentRecord record, long seq, DateTimeOffset now, List<CoverageSettingsEntry>? history = null) => new()
    {
        Id = Guid.NewGuid(),
        Type = EventType,
        Source = "operations",
        Time = now,
        IncidentId = record.Id,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(
            new IncidentUpdatedData { Incident = ToSummary(record), OpenedAt = record.OpenedAt, ClosedAt = record.ClosedAt, SearchEndedAt = record.SearchEndedAt, Outcome = record.Outcome, Settings = record.Settings, CoverageSettingsHistory = history ?? EffectiveHistory(record) },
            ContractJson.Options),
    };

    private static IncidentSummary ToSummary(IncidentRecord r) => new()
    {
        IncidentId = r.Id,
        Name = r.Name,
        Mode = r.Mode,
        State = r.State,
        SubStatus = r.SearchEndedAt is not null && r.State == OpenState ? "demobilizing" : null,
        PrimaryReferencePoint = new LatLon { Lat = r.ReferenceLat, Lon = r.ReferenceLon },
        SearchArea = SearchArea.Circle(r.ReferenceLat, r.ReferenceLon, r.SearchRadiusM),
        SearchAreaShape = new SearchAreaShape { Type = "circle", RadiusM = r.SearchRadiusM },
        Type = r.Type,
        Sensitivity = r.Sensitivity,
        OpenedAt = r.OpenedAt, // ICD-004 section 2.2 v0.6, OQ-044
        DisconnectedAt = r.DisconnectedAt,
        Version = r.Version,
    };

    private static DateTimeOffset Truncate(DateTimeOffset value) =>
        new(value.UtcTicks - (value.UtcTicks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
}
