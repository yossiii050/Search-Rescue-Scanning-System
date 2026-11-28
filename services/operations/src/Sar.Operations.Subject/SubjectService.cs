using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;
using Sar.Operations.Subject.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;
using SubjectModel = Sar.Contracts.Subject;

namespace Sar.Operations.Subject;

/// <summary>
/// Subjects (FR-208 to FR-210, FR-1001): non-sensitive fields, the photo, resolution. Every change commits the subject, its stream sequence, its
/// <c>subject-upserted</c> event, and its log entry in one transaction (ADR-0003, ADR-0021). Sensitive fields never pass through here (ADR-0022).
/// </summary>
internal sealed class SubjectService(
    SubjectDbContext db,
    IPhotoStore photos,
    IIncidentDirectory incidents,
    IIncidentService incidentService,
    IEventLog log,
    IOptions<SubjectOptions> options,
    TimeProvider time) : ISubjectService
{
    public const string EventType = "sar.operations.subject-upserted.v1";
    private const string OpenState = "open";
    private const string OtherOutcome = "other";
    private static readonly string[] EditableFields = ["displayLabel", "firstName", "lastName", "age", "description", "clothing", "equipment", "circumstances", "expectedVersion"];
    private static readonly string[] AllowedImageTypes = ["image/jpeg", "image/png", "image/webp"];
    private readonly SubjectOptions _options = options.Value;

    public async Task<Guid?> FindIncidentAsync(Guid subjectId, CancellationToken cancellationToken) =>
        await db.Subjects.AsNoTracking().Where(s => s.Id == subjectId).Select(s => (Guid?)s.IncidentId).SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false);

    public async Task<(IReadOnlyList<SubjectModel> Items, bool? AllResolved)> ListAsync(Guid incidentId, SubjectViewer viewer, CancellationToken cancellationToken)
    {
        var rows = await db.Subjects.AsNoTracking().Where(s => s.IncidentId == incidentId).OrderBy(s => s.ChangedAt).ThenBy(s => s.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        // FR-210 AC 3: true when there is at least one subject and every one is resolved; only for callers that see resolutions.
        bool? allResolved = viewer.C2 ? rows.Count > 0 && rows.All(r => r.ResolutionOutcome is not null) : null;
        return ([.. rows.Select(r => ToSubject(r, viewer))], allResolved);
    }

    public async Task<SubjectResult> AddAsync(Guid incidentId, CreateSubjectRequest request, string actor, SubjectViewer viewer, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var incident = await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return SubjectResult.Rejected(404, SubjectReasonCodes.IncidentNotFound);
        }

        // A repeated request returns the original subject (ICD-004 section 1.10).
        var existing = await db.Subjects.AsNoTracking().SingleOrDefaultAsync(s => s.IncidentId == incidentId && s.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
        if (existing is not null)
        {
            return SubjectResult.Ok(ToSubject(existing, viewer), 201);
        }

        var label = request.DisplayLabel?.Trim();
        if (string.IsNullOrEmpty(label) || label.Length > 100 || !Valid(request.FirstName, 100) || !Valid(request.LastName, 100) || !ValidAge(request.Age)
            || !Valid(request.Description, 2000) || !Valid(request.Clothing, 2000) || !Valid(request.Equipment, 2000) || !Valid(request.Circumstances, 4000))
        {
            return SubjectResult.Rejected(400, SubjectReasonCodes.SchemaInvalid);
        }

        if (!string.Equals(incident.State, OpenState, StringComparison.Ordinal))
        {
            return SubjectResult.Rejected(422, SubjectReasonCodes.IncidentNotOpen);
        }

        if (await db.Subjects.CountAsync(s => s.IncidentId == incidentId, cancellationToken).ConfigureAwait(false) >= _options.MaxSubjectsPerIncident)
        {
            return SubjectResult.Rejected(422, SubjectReasonCodes.LimitReached);
        }

        var now = Truncate(time.GetUtcNow());
        var record = new SubjectRecord
        {
            Id = Guid.NewGuid(),
            IncidentId = incidentId,
            RequestId = request.RequestId,
            DisplayLabel = label,
            FirstName = Clean(request.FirstName),
            LastName = Clean(request.LastName),
            Age = (int?)request.Age,
            Description = Clean(request.Description),
            Clothing = Clean(request.Clothing),
            Equipment = Clean(request.Equipment),
            Circumstances = Clean(request.Circumstances),
            ChangedAt = now,
            ChangedBy = actor,
            Version = 1,
        };

        try
        {
            await CommitAsync(record, isNew: true, actor, now, LogEntryTypes.SubjectAdded, LogEntryDraft.DataOf(new { displayLabel = record.DisplayLabel }), cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            db.ChangeTracker.Clear();
            var winner = await db.Subjects.AsNoTracking().SingleAsync(s => s.IncidentId == incidentId && s.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
            return SubjectResult.Ok(ToSubject(winner, viewer), 201);
        }

        return SubjectResult.Ok(ToSubject(record, viewer), 201);
    }

    public async Task<SubjectResult> EditAsync(Guid subjectId, JsonElement body, string actor, SubjectViewer viewer, CancellationToken cancellationToken)
    {
        var record = await db.Subjects.SingleOrDefaultAsync(s => s.Id == subjectId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return SubjectResult.Rejected(404, SubjectReasonCodes.SubjectNotFound);
        }

        if (body.ValueKind != JsonValueKind.Object || body.EnumerateObject().Any(p => !EditableFields.Contains(p.Name, StringComparer.Ordinal))
            || !body.TryGetProperty("expectedVersion", out var versionElement) || !versionElement.TryGetInt64(out var expectedVersion) || body.EnumerateObject().Count() < 2)
        {
            return SubjectResult.Rejected(400, SubjectReasonCodes.SchemaInvalid);
        }

        var changes = new List<(string Field, object? Old, object? New)>();
        foreach (var property in body.EnumerateObject().Where(p => p.Name != "expectedVersion"))
        {
            var isNull = property.Value.ValueKind == JsonValueKind.Null;
            if (property.Name == "age")
            {
                if (!isNull && !(property.Value.ValueKind == JsonValueKind.Number && property.Value.TryGetInt32(out var age) && ValidAge(age)))
                {
                    return SubjectResult.Rejected(400, SubjectReasonCodes.SchemaInvalid);
                }

                Set(changes, "age", record.Age, isNull ? null : property.Value.GetInt32());
                continue;
            }

            if ((!isNull && property.Value.ValueKind != JsonValueKind.String) || (isNull && property.Name == "displayLabel"))
            {
                return SubjectResult.Rejected(400, SubjectReasonCodes.SchemaInvalid);
            }

            var value = isNull ? null : Clean(property.Value.GetString());
            if (!ValidText(property.Name, value) || (property.Name == "displayLabel" && value is null))
            {
                return SubjectResult.Rejected(400, SubjectReasonCodes.SchemaInvalid);
            }

            Set(changes, property.Name, ReadText(record, property.Name), value);
        }

        if (record.Version != expectedVersion)
        {
            return SubjectResult.VersionConflict(Conflict(record));
        }

        if (!await IsOpenAsync(record.IncidentId, cancellationToken).ConfigureAwait(false))
        {
            return SubjectResult.Rejected(422, SubjectReasonCodes.IncidentNotOpen);
        }

        if (changes.Count == 0)
        {
            return SubjectResult.Ok(ToSubject(record, viewer));
        }

        foreach (var (field, _, newValue) in changes)
        {
            Apply(record, field, newValue);
        }

        return await TryCommitAsync(record, actor, LogEntryTypes.SubjectChanged, LogEntryDraft.ChangesData([.. changes]), viewer, cancellationToken).ConfigureAwait(false);
    }

    public async Task<SubjectResult> ResolveAsync(Guid subjectId, ResolveSubjectRequest request, string actor, SubjectViewer viewer, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var record = await db.Subjects.SingleOrDefaultAsync(s => s.Id == subjectId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return SubjectResult.Rejected(404, SubjectReasonCodes.SubjectNotFound);
        }

        var text = Clean(request.OutcomeText);
        if (string.IsNullOrEmpty(request.Outcome) || (text is not null && text.Length > 1000))
        {
            return SubjectResult.Rejected(400, SubjectReasonCodes.SchemaInvalid);
        }

        if (record.Version != request.ExpectedVersion)
        {
            return SubjectResult.VersionConflict(Conflict(record));
        }

        if (!await IsOpenAsync(record.IncidentId, cancellationToken).ConfigureAwait(false))
        {
            return SubjectResult.Rejected(422, SubjectReasonCodes.IncidentNotOpen);
        }

        if (record.ResolutionOutcome is not null)
        {
            return SubjectResult.Rejected(422, SubjectReasonCodes.AlreadyResolved);
        }

        if (!incidentService.GetCatalogs().SubjectOutcomes.Contains(request.Outcome, StringComparer.Ordinal))
        {
            return SubjectResult.CodeUnknown("outcome", request.Outcome);
        }

        if (request.Outcome == OtherOutcome && text is null)
        {
            return SubjectResult.Rejected(422, SubjectReasonCodes.OutcomeTextRequired);
        }

        var now = Truncate(time.GetUtcNow());
        record.ResolutionOutcome = request.Outcome;
        record.ResolutionText = text;
        record.ResolvedAt = now;
        record.ResolvedBy = actor;
        return await TryCommitAsync(record, actor, LogEntryTypes.SubjectResolved,
            LogEntryDraft.DataOf(text is null ? new { outcome = request.Outcome } : new { outcome = request.Outcome, outcomeText = text }), viewer, cancellationToken).ConfigureAwait(false);
    }

    public async Task<SubjectResult> PutPhotoAsync(Guid subjectId, byte[] image, string contentType, string actor, SubjectViewer viewer, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(image);
        var record = await db.Subjects.SingleOrDefaultAsync(s => s.Id == subjectId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return SubjectResult.Rejected(404, SubjectReasonCodes.SubjectNotFound);
        }

        if (!AllowedImageTypes.Contains(contentType, StringComparer.OrdinalIgnoreCase))
        {
            return SubjectResult.Rejected(415, SubjectReasonCodes.PhotoUnsupportedType);
        }

        if (image.Length > SubjectLimits.MaxPhotoBytes)
        {
            return SubjectResult.Rejected(413, SubjectReasonCodes.PhotoTooLarge);
        }

        if (!await IsOpenAsync(record.IncidentId, cancellationToken).ConfigureAwait(false))
        {
            return SubjectResult.Rejected(422, SubjectReasonCodes.IncidentNotOpen);
        }

        var jpeg = PhotoProcessor.Reencode(image, _options.MaxPhotoPixels);
        if (jpeg is null)
        {
            return SubjectResult.Rejected(422, SubjectReasonCodes.PhotoUndecodable);
        }

        await photos.SaveAsync(subjectId, jpeg, cancellationToken).ConfigureAwait(false);
        record.HasPhoto = true;
        record.PhotoVersion++;
        return await TryCommitAsync(record, actor, LogEntryTypes.SubjectPhotoChanged, LogEntryDraft.EmptyData, viewer, cancellationToken).ConfigureAwait(false);
    }

    public async Task<SubjectResult> DeletePhotoAsync(Guid subjectId, string actor, SubjectViewer viewer, CancellationToken cancellationToken)
    {
        var record = await db.Subjects.SingleOrDefaultAsync(s => s.Id == subjectId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return SubjectResult.Rejected(404, SubjectReasonCodes.SubjectNotFound);
        }

        if (!await IsOpenAsync(record.IncidentId, cancellationToken).ConfigureAwait(false))
        {
            return SubjectResult.Rejected(422, SubjectReasonCodes.IncidentNotOpen);
        }

        if (!record.HasPhoto)
        {
            return SubjectResult.Ok(ToSubject(record, viewer));
        }

        await photos.DeleteAsync(subjectId, cancellationToken).ConfigureAwait(false);
        record.HasPhoto = false;
        record.PhotoVersion++;
        return await TryCommitAsync(record, actor, LogEntryTypes.SubjectPhotoRemoved, LogEntryDraft.EmptyData, viewer, cancellationToken).ConfigureAwait(false);
    }

    public async Task<SubjectPhoto?> GetPhotoAsync(Guid subjectId, CancellationToken cancellationToken)
    {
        var version = await db.Subjects.AsNoTracking().Where(s => s.Id == subjectId && s.HasPhoto).Select(s => (long?)s.PhotoVersion).SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (version is null)
        {
            return null;
        }

        var data = await photos.GetAsync(subjectId, cancellationToken).ConfigureAwait(false);
        return data is null ? null : new SubjectPhoto(data, version.Value);
    }

    /// <summary>Increments the version and commits subject, stream sequence, event, and log entry in one transaction; a lost race is a conflict.</summary>
    private async Task<SubjectResult> TryCommitAsync(SubjectRecord record, string actor, string logType, JsonElement logData, SubjectViewer viewer, CancellationToken cancellationToken)
    {
        var now = Truncate(time.GetUtcNow());
        record.ChangedAt = now;
        record.ChangedBy = actor;
        record.Version++;
        try
        {
            await CommitAsync(record, isNew: false, actor, now, logType, logData, cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            var current = await db.Subjects.AsNoTracking().SingleAsync(s => s.Id == record.Id, cancellationToken).ConfigureAwait(false);
            return SubjectResult.VersionConflict(Conflict(current));
        }

        return SubjectResult.Ok(ToSubject(record, viewer));
    }

    private async Task CommitAsync(SubjectRecord record, bool isNew, string actor, DateTimeOffset now, string logType, JsonElement logData, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        if (isNew)
        {
            db.Subjects.Add(record);
        }

        var seq = await OperationsSequence.NextAsync(db, record.IncidentId, cancellationToken).ConfigureAwait(false);
        db.AddToOutbox(
            new EventEnvelope
            {
                Id = Guid.NewGuid(),
                Type = EventType,
                Source = "operations",
                Time = now,
                IncidentId = record.IncidentId,
                StreamSeq = seq,
                Data = JsonSerializer.SerializeToElement(ToSubject(record, SubjectViewer.Service), ContractJson.Options),
            },
            time);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await log.AppendAsync(db, new LogEntryDraft(record.IncidentId, actor, logType, [new LogRef { Kind = "subject", Id = record.Id }], logData), cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    private async Task<bool> IsOpenAsync(Guid incidentId, CancellationToken cancellationToken) =>
        await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false) is { State: OpenState };

    /// <summary>The subject at the viewer's tier: fields above it are omitted, not masked (FR-1001 AC 1); the resolution only for C2 viewers.</summary>
    private SubjectModel ToSubject(SubjectRecord r, SubjectViewer viewer) => new()
    {
        SubjectId = r.Id,
        IncidentId = r.IncidentId,
        DisplayLabel = r.DisplayLabel,
        FirstName = _options.Visible("firstName", viewer.Extended) ? r.FirstName : null,
        LastName = _options.Visible("lastName", viewer.Extended) ? r.LastName : null,
        Age = _options.Visible("age", viewer.Extended) ? r.Age : null,
        Description = _options.Visible("description", viewer.Extended) ? r.Description : null,
        Clothing = _options.Visible("clothing", viewer.Extended) ? r.Clothing : null,
        Equipment = _options.Visible("equipment", viewer.Extended) ? r.Equipment : null,
        Circumstances = _options.Visible("circumstances", viewer.Extended) ? r.Circumstances : null,
        HasPhoto = r.HasPhoto,
        PhotoVersion = r.HasPhoto ? r.PhotoVersion : null,
        Resolution = viewer.C2 && r.ResolutionOutcome is not null
            ? new SubjectResolution { Outcome = r.ResolutionOutcome, OutcomeText = r.ResolutionText, ResolvedAt = r.ResolvedAt!.Value, ResolvedBy = r.ResolvedBy! }
            : null,
        Version = r.Version,
    };

    private static void Set(List<(string Field, object? Old, object? New)> changes, string field, object? oldValue, object? newValue)
    {
        if (!Equals(oldValue, newValue))
        {
            changes.Add((field, oldValue, newValue));
        }
    }

    private static string? ReadText(SubjectRecord r, string field) => field switch
    {
        "displayLabel" => r.DisplayLabel,
        "firstName" => r.FirstName,
        "lastName" => r.LastName,
        "description" => r.Description,
        "clothing" => r.Clothing,
        "equipment" => r.Equipment,
        _ => r.Circumstances,
    };

    private static void Apply(SubjectRecord r, string field, object? value)
    {
        var text = value as string;
        switch (field)
        {
            case "displayLabel": r.DisplayLabel = text!; break;
            case "firstName": r.FirstName = text; break;
            case "lastName": r.LastName = text; break;
            case "age": r.Age = value as int?; break;
            case "description": r.Description = text; break;
            case "clothing": r.Clothing = text; break;
            case "equipment": r.Equipment = text; break;
            default: r.Circumstances = text; break;
        }
    }

    private static bool ValidText(string field, string? value) => value is null || value.Length <= field switch
    {
        "displayLabel" or "firstName" or "lastName" => 100,
        "circumstances" => 4000,
        _ => 2000,
    };

    private static bool Valid(string? value, int max) => value is null || value.Trim().Length <= max;

    private static bool ValidAge(long? age) => age is null or >= 0 and <= 130;

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static VersionConflictData Conflict(SubjectRecord r) => new() { CurrentVersion = r.Version, ChangedAt = r.ChangedAt, ChangedBy = r.ChangedBy };

    private static DateTimeOffset Truncate(DateTimeOffset value) => new(value.UtcTicks - (value.UtcTicks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
}
