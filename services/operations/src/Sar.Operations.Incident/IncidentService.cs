using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Messaging.Outbox;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Incident;

/// <summary>
/// Opens incidents (FR-201 subset) and serves their summary. The incident, its stream sequence, and its
/// <c>incident-updated</c> event are committed in one transaction (ADR-0003 rule 2, ICD-004 section 1.2).
/// </summary>
internal sealed class IncidentService(IncidentDbContext db, IOptions<IncidentOptions> options, TimeProvider time) : IIncidentService, IIncidentDirectory
{
    public const string EventType = "sar.operations.incident-updated.v1";
    private const string OpenState = "open";
    private readonly IncidentOptions _options = options.Value;

    public string DefaultMode => _options.DefaultMode;

    public async Task<OpenIncidentResult> OpenAsync(OpenIncidentRequest request, CancellationToken cancellationToken)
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

        var now = Truncate(time.GetUtcNow());
        var record = new IncidentRecord
        {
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
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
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

    public async Task<IncidentSummary?> GetSummaryAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var record = await db.Incidents.AsNoTracking().SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        return record is null ? null : ToSummary(record);
    }

    public async Task<IncidentInfo?> FindAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var record = await db.Incidents.AsNoTracking().SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        return record is null ? null : new IncidentInfo(record.Id, record.Mode, record.State, record.Settings);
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
            new IncidentUpdatedData { Incident = ToSummary(record), OpenedAt = record.OpenedAt, Settings = record.Settings, CoverageSettingsHistory = history ?? EffectiveHistory(record) },
            ContractJson.Options),
    };

    private static IncidentSummary ToSummary(IncidentRecord r) => new()
    {
        IncidentId = r.Id,
        Name = r.Name,
        Mode = r.Mode,
        State = r.State,
        PrimaryReferencePoint = new LatLon { Lat = r.ReferenceLat, Lon = r.ReferenceLon },
        SearchArea = SearchArea.Circle(r.ReferenceLat, r.ReferenceLon, r.SearchRadiusM),
        SearchAreaShape = new SearchAreaShape { Type = "circle", RadiusM = r.SearchRadiusM },
        Version = r.Version,
    };

    private static DateTimeOffset Truncate(DateTimeOffset value) =>
        new(value.UtcTicks - (value.UtcTicks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
}
