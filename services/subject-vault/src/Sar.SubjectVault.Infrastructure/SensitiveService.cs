using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.SubjectVault.Infrastructure;

/// <summary>What a request needs to know about the subject it names: its incident, the mode (scope E), and whether the incident is open.</summary>
internal sealed record SubjectContext(Guid SubjectId, Guid IncidentId, string Mode, bool IncidentOpen);

/// <summary>Outcome of a vault command: a payload, or a rejection with a status and reason code (ICD-006 section 1.6).</summary>
internal sealed record VaultResult<T>(T? Value, int Status, string? ReasonCode, VersionConflictData? Conflict = null)
    where T : class;

internal static class VaultResult
{
    public static VaultResult<T> Ok<T>(T value)
        where T : class => new(value, 200, null);

    public static VaultResult<T> Rejected<T>(int status, string reasonCode)
        where T : class => new(null, status, reasonCode);

    public static VaultResult<T> VersionConflict<T>(VersionConflictData conflict)
        where T : class => new(null, 409, "concurrency.version-conflict", conflict);
}

/// <summary>
/// Reads and writes the sensitive fields of subjects (FR-208, FR-209, FR-1006; ICD-006). A write and its <c>sensitive-fields-changed</c> event commit in one
/// transaction (ADR-0003); the event names the changed fields and carries no value (ADR-0022 rule 7). A closed incident is read-only (FR-214 AC 1).
/// </summary>
internal sealed partial class SensitiveService
{
    public const string ChangedEventType = "sar.subject-vault.sensitive-fields-changed.v1";
    public const string BackgroundField = "sensitiveBackground";
    public const string ContactsField = "contacts";

    private readonly VaultDbContext _db;
    private readonly VaultOptions _options;
    private readonly TimeProvider _time;

    public SensitiveService(VaultDbContext db, IOptions<VaultOptions> options, TimeProvider time)
    {
        _db = db;
        _options = options.Value;
        _time = time;
    }

    [GeneratedRegex(@"^\+[1-9][0-9]{6,14}$", RegexOptions.CultureInvariant)]
    private static partial Regex E164();

    /// <summary>
    /// The context of a subject. A subject the read model does not know yet is waited for, polling, up to <c>CatchUpWaitMs</c> (ADR-0022 rule 5, the
    /// eventual consistency between <c>operations</c> and the vault); then null: <c>404 subject.not-found</c>.
    /// </summary>
    public async Task<SubjectContext?> FindAsync(Guid subjectId, CancellationToken cancellationToken)
    {
        var deadline = _time.GetUtcNow().AddMilliseconds(_options.CatchUpWaitMs);
        while (true)
        {
            var found = await (
                from s in _db.Subjects.AsNoTracking()
                join i in _db.Incidents.AsNoTracking() on s.IncidentId equals i.IncidentId
                where s.SubjectId == subjectId
                select new SubjectContext(s.SubjectId, s.IncidentId, i.Mode, i.State == "open")).SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false);
            if (found is not null || _time.GetUtcNow() >= deadline)
            {
                return found;
            }

            await Task.Delay(TimeSpan.FromMilliseconds(50), cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>The sensitive fields; a subject never written has no contacts, no background, and version 0 (ICD-006 section 1.2).</summary>
    public async Task<SensitiveSubjectData> ReadAsync(SubjectContext subject, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(subject);

        // FR-1007 AC 1: every successful read of sensitive fields writes one record (who, which subject, when) in the same request, before the data is returned.
        _db.Access.Add(new AccessRow { RecordId = Guid.NewGuid(), SubjectId = subject.SubjectId, IncidentId = subject.IncidentId, Actor = actor, Time = Truncate(_time.GetUtcNow()) });
        await _db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);

        var row = await _db.Sensitive.AsNoTracking().SingleOrDefaultAsync(s => s.SubjectId == subject.SubjectId, cancellationToken).ConfigureAwait(false);
        return row is null
            ? new SensitiveSubjectData { SubjectId = subject.SubjectId, IncidentId = subject.IncidentId, Contacts = [], Version = 0 }
            : new SensitiveSubjectData
            {
                SubjectId = row.SubjectId,
                IncidentId = row.IncidentId,
                SensitiveBackground = row.SensitiveBackground,
                Contacts = ContactsOf(row),
                Version = row.Version,
                UpdatedAt = row.UpdatedAt,
                UpdatedBy = row.UpdatedBy,
            };
    }

    public async Task<VaultResult<SensitiveWriteResult>> WriteAsync(SubjectContext subject, PutSensitiveRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(subject);
        ArgumentNullException.ThrowIfNull(request);
        if (!Valid(request))
        {
            return VaultResult.Rejected<SensitiveWriteResult>(400, "request.schema-invalid");
        }

        var row = await _db.Sensitive.SingleOrDefaultAsync(s => s.SubjectId == subject.SubjectId, cancellationToken).ConfigureAwait(false);
        var currentVersion = row?.Version ?? 0;
        if (request.ExpectedVersion != currentVersion)
        {
            return VaultResult.VersionConflict<SensitiveWriteResult>(new VersionConflictData
            {
                CurrentVersion = Math.Max(currentVersion, 1),
                ChangedAt = row?.UpdatedAt ?? _time.GetUtcNow(),
                ChangedBy = row?.UpdatedBy,
            });
        }

        // FR-214 AC 1: a closed incident is read-only, in the vault too (ADR-0022 rule 6).
        var current = await IncidentOpenAsync(subject.IncidentId, cancellationToken).ConfigureAwait(false);
        if (!current)
        {
            return VaultResult.Rejected<SensitiveWriteResult>(422, "incident.not-open");
        }

        var background = Clean(request.SensitiveBackground);
        var contacts = request.Contacts.Select(Normalize).ToList();
        var changed = new List<string>();
        if (!string.Equals(background, row?.SensitiveBackground, StringComparison.Ordinal))
        {
            changed.Add(BackgroundField);
        }

        if (!string.Equals(JsonSerializer.Serialize(contacts, ContractJson.Options), row?.ContactsJson is { } stored ? JsonSerializer.Serialize(JsonSerializer.Deserialize<List<Contact>>(stored, ContractJson.Options), ContractJson.Options) : "[]", StringComparison.Ordinal))
        {
            changed.Add(ContactsField);
        }

        // A request that changes nothing stores nothing and publishes nothing; it returns the current state (ICD-006 section 1.3).
        if (changed.Count == 0)
        {
            return VaultResult.Ok(new SensitiveWriteResult { SubjectId = subject.SubjectId, IncidentId = subject.IncidentId, Version = currentVersion, UpdatedAt = row?.UpdatedAt, UpdatedBy = row?.UpdatedBy });
        }

        var now = Truncate(_time.GetUtcNow());
        var isNew = row is null;
        row ??= new SensitiveRow { SubjectId = subject.SubjectId, IncidentId = subject.IncidentId };
        row.SensitiveBackground = background;
        row.ContactsJson = JsonSerializer.Serialize(contacts, ContractJson.Options);
        row.Version = currentVersion + 1;
        row.UpdatedAt = now;
        row.UpdatedBy = actor;
        if (isNew)
        {
            _db.Sensitive.Add(row);
        }

        try
        {
            await using var transaction = await _db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
            _db.AddToOutbox(
                new EventEnvelope
                {
                    Id = Guid.NewGuid(),
                    Type = ChangedEventType,
                    Source = "subject-vault",
                    Time = now,
                    IncidentId = subject.IncidentId,
                    // Field names, the actor, and the time only: never a value (ADR-0022 rule 7).
                    Data = JsonSerializer.SerializeToElement(
                        new SensitiveFieldsChangedData { SubjectId = subject.SubjectId, IncidentId = subject.IncidentId, ChangedFields = changed, Actor = actor, OccurredAt = now, Version = row.Version },
                        ContractJson.Options),
                },
                _time);
            await _db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (Exception error) when (error is DbUpdateConcurrencyException || error is DbUpdateException { InnerException: PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } })
        {
            // A concurrent writer won: report the stored state as the conflict.
            _db.ChangeTracker.Clear();
            var winner = await _db.Sensitive.AsNoTracking().SingleOrDefaultAsync(s => s.SubjectId == subject.SubjectId, cancellationToken).ConfigureAwait(false);
            return VaultResult.VersionConflict<SensitiveWriteResult>(new VersionConflictData { CurrentVersion = Math.Max(winner?.Version ?? 1, 1), ChangedAt = winner?.UpdatedAt ?? now, ChangedBy = winner?.UpdatedBy });
        }

        // The response carries no value: a write never serves as a read (ICD-006 section 1.3).
        return VaultResult.Ok(new SensitiveWriteResult { SubjectId = subject.SubjectId, IncidentId = subject.IncidentId, Version = row.Version, UpdatedAt = now, UpdatedBy = actor });
    }

    /// <summary>The access record of one subject, newest first, with keyset paging by the sequence of the record (FR-1007; ICD-006 section 1.5). A null result: the cursor is invalid.</summary>
    public async Task<SensitiveAccessPage?> ListAccessAsync(Guid subjectId, string? cursor, int limit, CancellationToken cancellationToken)
    {
        long before = long.MaxValue;
        if (cursor is not null && !long.TryParse(cursor, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out before))
        {
            return null;
        }

        var rows = await _db.Access.AsNoTracking().Where(a => a.SubjectId == subjectId && a.Seq < before).OrderByDescending(a => a.Seq).Take(limit + 1).ToListAsync(cancellationToken).ConfigureAwait(false);
        var items = rows.Take(limit).Select(a => new SensitiveAccessRecord { RecordId = a.RecordId, SubjectId = a.SubjectId, IncidentId = a.IncidentId, Actor = a.Actor, Time = a.Time }).ToList();
        return new SensitiveAccessPage { Items = items, NextCursor = rows.Count > limit ? rows[limit - 1].Seq.ToString(System.Globalization.CultureInfo.InvariantCulture) : null };
    }

    private async Task<bool> IncidentOpenAsync(Guid incidentId, CancellationToken cancellationToken) =>
        await _db.Incidents.AsNoTracking().Where(i => i.IncidentId == incidentId).Select(i => i.State).SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false) == "open";

    private static List<Contact> ContactsOf(SensitiveRow row) => JsonSerializer.Deserialize<List<Contact>>(row.ContactsJson, ContractJson.Options) ?? [];

    private static bool Valid(PutSensitiveRequest request) =>
        request.Contacts is { Count: <= 10 }
        && request.ExpectedVersion >= 0
        && (request.SensitiveBackground is null || request.SensitiveBackground.Length <= 4000)
        && request.Contacts.All(c => c is not null
            && !string.IsNullOrWhiteSpace(c.Name) && c.Name.Trim().Length <= 100
            && (c.Relation is null || c.Relation.Length <= 100)
            && (c.Notes is null || c.Notes.Length <= 1000)
            && (c.Phone is null || E164().IsMatch(c.Phone)));

    private static Contact Normalize(Contact c) => new() { Name = c.Name.Trim(), Relation = Clean(c.Relation), Phone = Clean(c.Phone), Notes = Clean(c.Notes) };

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static DateTimeOffset Truncate(DateTimeOffset value) => new(value.UtcTicks - (value.UtcTicks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
}
