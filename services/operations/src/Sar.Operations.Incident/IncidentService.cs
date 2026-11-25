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
            Version = 1,
        };

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        var seq = await OperationsSequence.NextAsync(db, record.Id, cancellationToken).ConfigureAwait(false);
        db.Incidents.Add(record);
        db.AddToOutbox(UpdatedEvent(record, seq, now), time);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);

        return OpenIncidentResult.Created(ToSummary(record));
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

    private static EventEnvelope UpdatedEvent(IncidentRecord record, long seq, DateTimeOffset now) => new()
    {
        Id = Guid.NewGuid(),
        Type = EventType,
        Source = "operations",
        Time = now,
        IncidentId = record.Id,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(
            new IncidentUpdatedData { Incident = ToSummary(record), OpenedAt = record.OpenedAt, Settings = record.Settings },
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
