using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;
using Sar.Operations.Participation.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;
using ParticipationModel = Sar.Contracts.Participation;

namespace Sar.Operations.Participation;

/// <summary>
/// Simulated participations (FR-513 AC 3, AC 5) and their state changes (FR-307 subset, ADR-0015). Every change commits the participation,
/// its stream sequence, and its <c>participation-upserted</c> event in one transaction (ADR-0003 rule 2, ICD-004 section 2.3).
/// </summary>
internal sealed class ParticipationService(ParticipationDbContext db, IIncidentDirectory incidents, IEventLog log, TimeProvider time) : IParticipationService, IParticipantSnapshotSource, IParticipationCounts
{
    private static readonly string[] TerminalStates = ["checked-out", "rejected", "removed"];

    public async Task<IReadOnlyDictionary<Guid, int>> CountActiveAsync(IReadOnlyCollection<Guid> incidentIds, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(incidentIds);
        var ids = incidentIds.ToArray();
        var counts = await db.Participations.AsNoTracking()
            .Where(p => ids.Contains(p.IncidentId) && !TerminalStates.Contains(p.State))
            .GroupBy(p => p.IncidentId).Select(g => new { g.Key, Count = g.Count() })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return counts.ToDictionary(c => c.Key, c => c.Count);
    }

    public const string EventType = "sar.operations.participation-upserted.v1";
    private const string TrainedLevel = "trained";

    public async Task<ParticipationInfo?> FindAsync(Guid participationId, CancellationToken cancellationToken)
    {
        var record = await db.Participations.AsNoTracking().SingleOrDefaultAsync(p => p.Id == participationId, cancellationToken).ConfigureAwait(false);
        return record is null ? null : new ParticipationInfo(record.Id, record.IncidentId, record.IsSimulated);
    }

    public async Task<ParticipationResult> CreateSimulatedAsync(Guid incidentId, CreateSimulatedParticipationRequest request, string createdBy, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        // A repeated request id returns the original result (ICD-004 section 1.3).
        var existing = await db.Participations.AsNoTracking().SingleOrDefaultAsync(p => p.IncidentId == incidentId && p.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
        if (existing is not null)
        {
            return ParticipationResult.Ok(ToParticipation(existing));
        }

        var incident = await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return ParticipationResult.Rejected(404, IncidentReasonCodes.NotFound);
        }

        // FR-513 AC 1: simulated searchers exist only in Exercise incidents.
        if (!string.Equals(incident.Mode, "exercise", StringComparison.Ordinal))
        {
            return ParticipationResult.Rejected(422, IncidentReasonCodes.NotExercise);
        }

        if (!string.Equals(incident.State, "open", StringComparison.Ordinal))
        {
            return ParticipationResult.Rejected(422, IncidentReasonCodes.NotOpen);
        }

        // FR-211 AC 3: after the end of the search nobody joins.
        if (incident.SearchEnded)
        {
            return ParticipationResult.Rejected(422, ParticipationReasonCodes.NotAcceptingJoins);
        }

        var name = request.DisplayName?.Trim();
        if (string.IsNullOrEmpty(name) || name.Length > 100)
        {
            return ParticipationResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
        }

        var now = Truncate(time.GetUtcNow());
        var record = new ParticipationRecord
        {
            Id = Guid.NewGuid(),
            IncidentId = incidentId,
            RequestId = request.RequestId,
            DisplayName = name,
            State = ParticipationStates.Joined,
            StateChangedAt = now,
            TrustLevel = TrainedLevel, // FR-513 AC 3, A-SRS-25
            IsSimulated = true, // FR-513 AC 5
            CollectionWindows = [],
            ChangedBy = createdBy, // OQ-034: the caller's actor (for the simulator `client:simulator`), not a fixed label
            CreatedBy = createdBy,
            Version = 1,
        };

        try
        {
            await SaveWithEventAsync(record, isNew: true, now, createdBy, LogEntryTypes.ParticipationCreated, LogEntryDraft.DataOf(new { displayName = record.DisplayName, isSimulated = true }), cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            // A concurrent request with the same id won: return its result.
            var winner = await db.Participations.AsNoTracking().SingleAsync(p => p.IncidentId == incidentId && p.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
            return ParticipationResult.Ok(ToParticipation(winner));
        }

        return ParticipationResult.Ok(ToParticipation(record), 201);
    }

    public async Task<ParticipationResult> ChangeStateAsync(Guid participationId, ChangeParticipationStateRequest request, string changedBy, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var record = await db.Participations.SingleOrDefaultAsync(p => p.Id == participationId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return ParticipationResult.Rejected(404, ParticipationReasonCodes.NotFound);
        }

        // ADR-0015 rule 2 and 3: a stale version is a conflict that says what changed, by whom, and when.
        if (record.Version != request.ExpectedVersion)
        {
            return ParticipationResult.VersionConflict(Conflict(record));
        }

        // FR-214 AC 1: a closed incident is read-only.
        if (await incidents.FindAsync(record.IncidentId, cancellationToken).ConfigureAwait(false) is not { State: "open" })
        {
            return ParticipationResult.Rejected(422, IncidentReasonCodes.NotOpen);
        }

        // FR-307 AC 2: any other transition is rejected.
        if (!ParticipationStates.CanTransition(record.State, request.TargetState))
        {
            return ParticipationResult.Rejected(422, ParticipationReasonCodes.TransitionNotAllowed);
        }

        var now = Truncate(time.GetUtcNow());
        var wasCollecting = ParticipationStates.CollectsLocation(record.State);
        var willCollect = ParticipationStates.CollectsLocation(request.TargetState);
        var windows = record.CollectionWindows.ToList();
        if (!wasCollecting && willCollect)
        {
            windows.Add(new CollectionWindow { From = now }); // FR-515: a window opens when scanning starts
        }
        else if (wasCollecting && !willCollect && windows.Count > 0 && windows[^1].To is null)
        {
            windows[^1] = new CollectionWindow { From = windows[^1].From, To = now };
        }

        var previousState = record.State;
        record.CollectionWindows = windows;
        record.State = request.TargetState;
        record.StateChangedAt = now;
        record.ChangedBy = changedBy;
        record.Version++;
        if (ParticipationStates.IsTerminal(record.State))
        {
            record.EndedAt = now; // FR-516: reports after it are rejected
            record.EndReason = record.State; // `checked-out`
        }

        try
        {
            await SaveWithEventAsync(record, isNew: false, now, changedBy, LogEntryTypes.ParticipationStateChanged, LogEntryDraft.ChangesData(("state", previousState, request.TargetState)), cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            // Another writer changed it between the read and the commit: report the current state as the conflict.
            db.ChangeTracker.Clear();
            var current = await db.Participations.AsNoTracking().SingleAsync(p => p.Id == participationId, cancellationToken).ConfigureAwait(false);
            return ParticipationResult.VersionConflict(Conflict(current));
        }

        return ParticipationResult.Ok(ToParticipation(record));
    }

    /// <summary>The participants part of the operations snapshot (ICD-002 section 4).</summary>
    public async Task<IReadOnlyList<ParticipantSummary>> GetAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var records = await db.Participations.AsNoTracking().Where(p => p.IncidentId == incidentId).OrderBy(p => p.StateChangedAt).ThenBy(p => p.Id)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return [.. records.Select(r => new ParticipantSummary
        {
            ParticipationId = r.Id,
            DisplayName = r.DisplayName,
            State = r.State,
            TrustLevel = r.TrustLevel,
            IsSimulated = r.IsSimulated,
            Version = r.Version,
        })];
    }

    private async Task SaveWithEventAsync(ParticipationRecord record, bool isNew, DateTimeOffset now, string actor, string logType, System.Text.Json.JsonElement logData, CancellationToken cancellationToken)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        var seq = await OperationsSequence.NextAsync(db, record.IncidentId, cancellationToken).ConfigureAwait(false);
        if (isNew)
        {
            db.Participations.Add(record);
        }

        db.AddToOutbox(UpdatedEvent(record, seq, now), time);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await log.AppendAsync(db, new LogEntryDraft(record.IncidentId, actor, logType, [new LogRef { Kind = "participation", Id = record.Id }], logData), cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    internal static EventEnvelope UpdatedEvent(ParticipationRecord r, long seq, DateTimeOffset now) => new()
    {
        Id = Guid.NewGuid(),
        Type = EventType,
        Source = "operations",
        Time = now,
        IncidentId = r.IncidentId,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(
            new ParticipationUpsertedData
            {
                ParticipationId = r.Id,
                DisplayName = r.DisplayName,
                State = r.State,
                StateChangedAt = r.StateChangedAt,
                TrustLevel = r.TrustLevel,
                IsSimulated = r.IsSimulated,
                CollectionWindows = [.. r.CollectionWindows],
                EndedAt = r.EndedAt,
                EndReason = r.EndReason,
                CreatedBy = r.CreatedBy,
                Version = r.Version,
            },
            ContractJson.Options),
    };

    private static ParticipationModel ToParticipation(ParticipationRecord r) => new()
    {
        ParticipationId = r.Id,
        IncidentId = r.IncidentId,
        DisplayName = r.DisplayName,
        State = r.State,
        TrustLevel = r.TrustLevel,
        IsSimulated = r.IsSimulated,
        Version = r.Version,
    };

    private static VersionConflictData Conflict(ParticipationRecord r) => new()
    {
        CurrentVersion = r.Version,
        ChangedAt = r.StateChangedAt,
        ChangedBy = r.ChangedBy,
    };

    private static DateTimeOffset Truncate(DateTimeOffset value) =>
        new(value.UtcTicks - (value.UtcTicks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
}
