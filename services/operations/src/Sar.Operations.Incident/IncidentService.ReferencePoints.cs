using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Incident;

/// <summary>Reference points (FR-205, FR-206; ICD-004 section 1.9).</summary>
internal sealed partial class IncidentService
{
    public const string ReferencePointEventType = "sar.operations.reference-point-upserted.v1";

    private static readonly string[] EditableFields = ["type", "location", "time", "source", "confidence", "expectedVersion"];

    public async Task<IReadOnlyList<ReferencePoint>> GetReferencePointsAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var rows = await db.ReferencePoints.AsNoTracking().Where(r => r.IncidentId == incidentId).OrderByDescending(r => r.IsPrimary).ThenBy(r => r.ChangedAt).ThenBy(r => r.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        return [.. rows.Select(ToReferencePoint)];
    }

    public async Task<ReferencePointResult> AddReferencePointAsync(Guid incidentId, CreateReferencePointRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var incident = await db.Incidents.AsNoTracking().SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return ReferencePointResult.Rejected(404, IncidentReasonCodes.NotFound);
        }

        // A repeated request returns the original point (ICD-004 section 1.9).
        var existing = await db.ReferencePoints.AsNoTracking().SingleOrDefaultAsync(r => r.IncidentId == incidentId && r.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
        if (existing is not null)
        {
            return ReferencePointResult.Ok(ToReferencePoint(existing), 201);
        }

        if (request.Location is null || !ValidLocation(request.Location) || !ValidSource(request.Source))
        {
            return ReferencePointResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
        }

        if (!string.Equals(incident.State, OpenState, StringComparison.Ordinal))
        {
            return ReferencePointResult.Rejected(422, IncidentReasonCodes.NotOpen);
        }

        if (CatalogViolation(request.Type, request.Confidence) is { } unknown)
        {
            return unknown;
        }

        var now = Truncate(time.GetUtcNow());
        var record = new ReferencePointRecord
        {
            Id = Guid.NewGuid(),
            IncidentId = incidentId,
            RequestId = request.RequestId,
            Type = request.Type,
            Lat = request.Location.Lat,
            Lon = request.Location.Lon,
            Time = request.Time,
            Source = request.Source?.Trim(),
            Confidence = request.Confidence,
            IsPrimary = false,
            ChangedAt = now,
            ChangedBy = actor,
            Version = 1,
        };

        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
            db.ReferencePoints.Add(record);
            db.AddToOutbox(ReferencePointEvent(record, await OperationsSequence.NextAsync(db, incidentId, cancellationToken).ConfigureAwait(false), now), time);
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await log.AppendAsync(
                db,
                new LogEntryDraft(incidentId, actor, LogEntryTypes.ReferencePointAdded, [new LogRef { Kind = "reference-point", Id = record.Id }],
                    LogEntryDraft.DataOf(new { type = record.Type, location = new { lat = record.Lat, lon = record.Lon }, isPrimary = false })),
                cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            // The same request arrived twice at once: the other one won.
            db.ChangeTracker.Clear();
            var winner = await db.ReferencePoints.AsNoTracking().SingleAsync(r => r.IncidentId == incidentId && r.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
            return ReferencePointResult.Ok(ToReferencePoint(winner), 201);
        }

        return ReferencePointResult.Ok(ToReferencePoint(record), 201);
    }

    public async Task<ReferencePointResult> EditReferencePointAsync(Guid referencePointId, JsonElement body, string actor, CancellationToken cancellationToken)
    {
        var record = await db.ReferencePoints.SingleOrDefaultAsync(r => r.Id == referencePointId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return ReferencePointResult.Rejected(404, ReferencePointNotFound);
        }

        if (body.ValueKind != JsonValueKind.Object || body.EnumerateObject().Any(p => !EditableFields.Contains(p.Name, StringComparer.Ordinal))
            || !body.TryGetProperty("expectedVersion", out var versionElement) || !versionElement.TryGetInt64(out var expectedVersion) || body.EnumerateObject().Count() < 2)
        {
            return ReferencePointResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
        }

        // Parse every field before changing anything: `null` clears an optional field, an absent field is kept.
        string? type = null;
        LatLon? location = null;
        (bool Set, DateTimeOffset? Value) newTime = (false, null);
        (bool Set, string? Value) newSource = (false, null);
        (bool Set, string? Value) newConfidence = (false, null);
        foreach (var property in body.EnumerateObject())
        {
            var isNull = property.Value.ValueKind == JsonValueKind.Null;
            switch (property.Name)
            {
                case "type" when property.Value.ValueKind == JsonValueKind.String:
                    type = property.Value.GetString();
                    break;
                case "location" when property.Value.ValueKind == JsonValueKind.Object:
                    location = property.Value.Deserialize<LatLon>(ContractJson.Options);
                    if (location is null || !ValidLocation(location))
                    {
                        return ReferencePointResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
                    }

                    break;
                case "time" when isNull || property.Value.ValueKind == JsonValueKind.String:
                    if (!isNull && !DateTimeOffset.TryParse(property.Value.GetString(), System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal, out var parsed))
                    {
                        return ReferencePointResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
                    }

                    newTime = (true, isNull ? null : Truncate(DateTimeOffset.Parse(property.Value.GetString()!, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal)));
                    break;
                case "source" when isNull || property.Value.ValueKind == JsonValueKind.String:
                    newSource = (true, property.Value.GetString()?.Trim());
                    if (!isNull && !ValidSource(newSource.Value))
                    {
                        return ReferencePointResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
                    }

                    break;
                case "confidence" when isNull || property.Value.ValueKind == JsonValueKind.String:
                    newConfidence = (true, property.Value.GetString());
                    break;
                case "expectedVersion":
                    break;
                default:
                    return ReferencePointResult.Rejected(400, IncidentReasonCodes.SchemaInvalid); // `type` or `location` cannot be null
            }
        }

        if (record.Version != expectedVersion)
        {
            return ReferencePointResult.VersionConflict(new VersionConflictData { CurrentVersion = record.Version, ChangedAt = record.ChangedAt, ChangedBy = record.ChangedBy });
        }

        var incident = await db.Incidents.SingleAsync(i => i.Id == record.IncidentId, cancellationToken).ConfigureAwait(false);
        if (!string.Equals(incident.State, OpenState, StringComparison.Ordinal))
        {
            return ReferencePointResult.Rejected(422, IncidentReasonCodes.NotOpen);
        }

        if (CatalogViolation(type ?? record.Type, newConfidence.Set ? newConfidence.Value : null) is { } unknown)
        {
            return unknown;
        }

        var changes = new List<(string Field, object? Old, object? New)>();
        var moved = false;
        if (type is not null && type != record.Type)
        {
            changes.Add(("type", record.Type, type));
            record.Type = type;
        }

        if (location is not null && (location.Lat != record.Lat || location.Lon != record.Lon))
        {
            changes.Add(("location", new { lat = record.Lat, lon = record.Lon }, new { lat = location.Lat, lon = location.Lon }));
            record.Lat = location.Lat;
            record.Lon = location.Lon;
            moved = true;
        }

        if (newTime.Set && newTime.Value != record.Time)
        {
            changes.Add(("time", record.Time, newTime.Value));
            record.Time = newTime.Value;
        }

        if (newSource.Set && newSource.Value != record.Source)
        {
            changes.Add(("source", record.Source, newSource.Value));
            record.Source = newSource.Value;
        }

        if (newConfidence.Set && newConfidence.Value != record.Confidence)
        {
            changes.Add(("confidence", record.Confidence, newConfidence.Value));
            record.Confidence = newConfidence.Value;
        }

        if (changes.Count == 0)
        {
            return ReferencePointResult.Ok(ToReferencePoint(record));
        }

        var now = Truncate(time.GetUtcNow());
        record.ChangedAt = now;
        record.ChangedBy = actor;
        record.Version++;
        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);

            // FR-206 AC 2: moving the primary moves the search-area center and increments the incident version in the same transaction.
            // Recorded coverage and tasks are untouched; `coverage` keeps its projection origin (ADR-0018 rule 1, FR-206 AC 3).
            var movesSearchArea = record.IsPrimary && moved;
            var oldCenter = (incident.ReferenceLat, incident.ReferenceLon);
            if (movesSearchArea)
            {
                incident.ReferenceLat = record.Lat;
                incident.ReferenceLon = record.Lon;
                incident.ChangedAt = now;
                incident.ChangedBy = actor;
                incident.Version++;
                db.AddToOutbox(UpdatedEvent(incident, await OperationsSequence.NextAsync(db, incident.Id, cancellationToken).ConfigureAwait(false), now), time);
            }

            db.AddToOutbox(ReferencePointEvent(record, await OperationsSequence.NextAsync(db, incident.Id, cancellationToken).ConfigureAwait(false), now), time);
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);

            var refs = new List<LogRef> { new() { Kind = "reference-point", Id = record.Id } };
            await log.AppendAsync(
                db,
                new LogEntryDraft(incident.Id, actor, moved ? LogEntryTypes.ReferencePointMoved : LogEntryTypes.ReferencePointChanged, refs, LogEntryDraft.ChangesData([.. changes])),
                cancellationToken).ConfigureAwait(false);
            if (movesSearchArea)
            {
                await log.AppendAsync(
                    db,
                    new LogEntryDraft(incident.Id, actor, LogEntryTypes.SearchAreaChanged, [new LogRef { Kind = "incident", Id = incident.Id }],
                        LogEntryDraft.ChangesData(("center", new { lat = oldCenter.ReferenceLat, lon = oldCenter.ReferenceLon }, new { lat = record.Lat, lon = record.Lon }))),
                    cancellationToken).ConfigureAwait(false);
            }

            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            var current = await db.ReferencePoints.AsNoTracking().SingleAsync(r => r.Id == referencePointId, cancellationToken).ConfigureAwait(false);
            return ReferencePointResult.VersionConflict(new VersionConflictData { CurrentVersion = current.Version, ChangedAt = current.ChangedAt, ChangedBy = current.ChangedBy });
        }

        return ReferencePointResult.Ok(ToReferencePoint(record));
    }

    private ReferencePointResult? CatalogViolation(string type, string? confidence)
    {
        if (!_options.Catalogs.ReferencePointTypes.Contains(type, StringComparer.Ordinal))
        {
            return ReferencePointResult.CodeUnknown("type", type);
        }

        return confidence is not null && !_options.Catalogs.ReferencePointConfidences.Contains(confidence, StringComparer.Ordinal)
            ? ReferencePointResult.CodeUnknown("confidence", confidence)
            : null;
    }

    private static bool ValidLocation(LatLon location) =>
        double.IsFinite(location.Lat) && double.IsFinite(location.Lon) && location.Lat is >= -90 and <= 90 && location.Lon is >= -180 and <= 180;

    private static bool ValidSource(string? source) => source is null || (source.Trim().Length is >= 1 and <= 200);

    private static ReferencePoint ToReferencePoint(ReferencePointRecord r) => new()
    {
        ReferencePointId = r.Id,
        IncidentId = r.IncidentId,
        Type = r.Type,
        Location = new LatLon { Lat = r.Lat, Lon = r.Lon },
        Time = r.Time,
        Source = r.Source,
        Confidence = r.Confidence,
        IsPrimary = r.IsPrimary,
        Version = r.Version,
    };

    private static EventEnvelope ReferencePointEvent(ReferencePointRecord record, long seq, DateTimeOffset now) => new()
    {
        Id = Guid.NewGuid(),
        Type = ReferencePointEventType,
        Source = "operations",
        Time = now,
        IncidentId = record.IncidentId,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(ToReferencePoint(record), ContractJson.Options),
    };

    private const string ReferencePointNotFound = "reference-point.not-found";
}
