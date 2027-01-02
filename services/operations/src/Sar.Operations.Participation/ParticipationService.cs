using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Operations.Alerts.Contracts;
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
internal sealed class ParticipationService(ParticipationDbContext db, IIncidentDirectory incidents, IEventLog log, IAlerts alerts, IDownlink downlink, IEnumerable<IParticipationObserver> observers, TimeProvider time) : IParticipationService, IParticipantSnapshotSource, IParticipationCounts
{
    private static readonly string[] TerminalStates = ParticipationStates.TerminalStates;
    private static readonly string[] StateEndpointTargets = [ParticipationStates.Joined, ParticipationStates.Scanning, ParticipationStates.Paused, ParticipationStates.CheckedOut];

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
    private const string CommanderAppointment = "incident-commander";
    private const string SystemActor = "system";
    private const string TrainedLevel = "trained";
    private const string CasualLevel = "casual";
    /// <summary>The data notice time is the device clock (ICD-004 §1.21); a phone a little ahead of the server must still be able to join (OQ-157).</summary>
    private static readonly TimeSpan DataNoticeClockSkew = TimeSpan.FromMinutes(5);
    private static readonly string[] TrustLevels = [CasualLevel, TrainedLevel, "tl-qualified"];

    public async Task<ParticipationInfo?> FindAsync(Guid participationId, CancellationToken cancellationToken)
    {
        var record = await db.Participations.AsNoTracking().SingleOrDefaultAsync(p => p.Id == participationId, cancellationToken).ConfigureAwait(false);
        return record is null ? null : new ParticipationInfo(record.Id, record.IncidentId, record.IsSimulated);
    }

    public async Task<ParticipationInfo?> FindOwnedAsync(Guid participationId, Guid userId, CancellationToken cancellationToken)
    {
        var record = await db.Participations.AsNoTracking().SingleOrDefaultAsync(p => p.Id == participationId && p.UserId == userId, cancellationToken).ConfigureAwait(false);
        return record is null ? null : new ParticipationInfo(record.Id, record.IncidentId, record.IsSimulated);
    }

    public async Task<ParticipationModel?> GetOwnedAsync(Guid participationId, Guid userId, CancellationToken cancellationToken)
    {
        var record = await db.Participations.AsNoTracking().SingleOrDefaultAsync(p => p.Id == participationId && p.UserId == userId, cancellationToken).ConfigureAwait(false);
        return record is null ? null : ToParticipation(record);
    }

    public async Task<IReadOnlyDictionary<Guid, FieldParticipationReference>> ListOwnedActiveAsync(Guid userId, IReadOnlyCollection<Guid> incidentIds, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(incidentIds);
        var ids = incidentIds.ToArray();
        var records = await db.Participations.AsNoTracking()
            .Where(p => p.UserId == userId && ids.Contains(p.IncidentId) && !TerminalStates.Contains(p.State))
            .Select(p => new { p.IncidentId, p.Id, p.State, p.Version })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return records.ToDictionary(
            p => p.IncidentId,
            p => new FieldParticipationReference { ParticipationId = p.Id, State = p.State, Version = checked((int)p.Version) });
    }

    public async Task<ParticipationResult> JoinAsync(Guid incidentId, JoinRequest request, FieldJoiner joiner, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(joiner);

        // A replay of the same caller's request id returns the original participation, even if incident state later changed.
        var existingRequest = await db.Participations.AsNoTracking()
            .SingleOrDefaultAsync(p => p.UserId == joiner.UserId && p.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
        if (existingRequest is not null)
        {
            return ParticipationResult.Ok(ToParticipation(existingRequest));
        }

        // Rejection order is binding (ICD-004 section 1.21 rule 3).
        var incident = await incidents.FindAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (incident is null)
        {
            return ParticipationResult.Rejected(404, IncidentReasonCodes.NotFound);
        }

        if (!string.Equals(incident.State, "open", StringComparison.Ordinal))
        {
            return ParticipationResult.Rejected(422, IncidentReasonCodes.NotOpen);
        }

        if (incident.SearchEnded || incident.Disconnected) // FR-211 AC 3, FR-1008 AC 5
        {
            return ParticipationResult.Rejected(422, ParticipationReasonCodes.NotAcceptingJoins);
        }

        if (await db.Participations.AsNoTracking().AnyAsync(p => p.UserId == joiner.UserId && !TerminalStates.Contains(p.State), cancellationToken).ConfigureAwait(false))
        {
            return ParticipationResult.Rejected(409, ParticipationReasonCodes.AlreadyActive);
        }

        // FR-319 AC 5 bars who command removed. A participation that a block ended bars nobody: an unblocked user joins anew (FR-113 AC 5).
        if (await db.Participations.AsNoTracking().AnyAsync(p => p.UserId == joiner.UserId && p.IncidentId == incidentId && p.State == ParticipationStates.Removed
            && p.EndReason != ParticipationStates.BlockedEndReason, cancellationToken).ConfigureAwait(false))
        {
            return ParticipationResult.Rejected(403, ParticipationReasonCodes.RejoinNotAllowed);
        }

        var displayName = joiner.DisplayName.Trim();
        if (request.RequestId == Guid.Empty || string.IsNullOrWhiteSpace(displayName) || displayName.Length > 200
            || request.DataNoticeAcceptedAt == default || request.DataNoticeAcceptedAt > time.GetUtcNow() + DataNoticeClockSkew
            || request.BatteryPctAtJoin is < 0 or > 100
            || !TrustLevels.Contains(joiner.TrustLevel, StringComparer.Ordinal))
        {
            return ParticipationResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
        }

        // The identity read model does not include qualification sensitivity metadata. Persist only the two trust tags that ICD-005 defines as
        // the trust-level inputs; other tags wait for a public identity projection that carries sensitivity classification (OQ-126).
        var qualifications = joiner.QualificationCodes
            .Where(code => code is "trained" or "tl-qualified")
            .Distinct(StringComparer.Ordinal)
            .ToList();
        var now = Truncate(time.GetUtcNow());
        var record = new ParticipationRecord
        {
            Id = Guid.NewGuid(),
            IncidentId = incidentId,
            UserId = joiner.UserId,
            DataNoticeAcceptedAt = request.DataNoticeAcceptedAt,
            RequestId = request.RequestId,
            DisplayName = displayName,
            State = string.Equals(joiner.TrustLevel, CasualLevel, StringComparison.Ordinal) ? ParticipationStates.PendingApproval : ParticipationStates.Joined,
            StateChangedAt = now,
            TrustLevel = joiner.TrustLevel,
            Qualifications = qualifications,
            LowBatteryAtJoinPct = request.BatteryPctAtJoin is { } joinBattery && joinBattery < incident.Settings.LowBatteryPct ? joinBattery : null,
            IsSimulated = false,
            CollectionWindows = [],
            ChangedBy = joiner.UserId.ToString("D"),
            CreatedBy = joiner.UserId.ToString("D"),
            Version = 1,
        };

        try
        {
            await SaveWithEventAsync(record, isNew: true, now, record.CreatedBy, LogEntryTypes.ParticipationCreated,
                LogEntryDraft.DataOf(new { displayName = record.DisplayName, isSimulated = false }), cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            var winner = await db.Participations.AsNoTracking()
                .SingleOrDefaultAsync(p => p.UserId == joiner.UserId && p.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
            if (winner is not null)
            {
                return ParticipationResult.Ok(ToParticipation(winner));
            }

            throw;
        }

        return ParticipationResult.Ok(ToParticipation(record), 201);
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
        if (incident.SearchEnded || incident.Disconnected) // FR-211 AC 3, FR-1008 AC 5
        {
            return ParticipationResult.Rejected(422, ParticipationReasonCodes.NotAcceptingJoins);
        }

        var name = request.DisplayName?.Trim();
        var trustLevel = request.TrustLevel ?? TrainedLevel;
        var qualifications = request.Qualifications?.Distinct(StringComparer.Ordinal).ToList() ?? [];
        var appointments = request.Appointments?.Distinct(StringComparer.Ordinal).ToList() ?? [];
        if (string.IsNullOrEmpty(name) || name.Length > 100 || !TrustLevels.Contains(trustLevel, StringComparer.Ordinal)
            || qualifications.Count > 20 || qualifications.Any(q => string.IsNullOrEmpty(q) || q.Length > 64)
            || appointments.Any(a => !string.Equals(a, CommanderAppointment, StringComparison.Ordinal))
            || request.BatteryPctAtJoin is < 0 or > 100)
        {
            return ParticipationResult.Rejected(400, IncidentReasonCodes.SchemaInvalid);
        }

        // ADR-0025 rule 19: at most one live Incident Commander per incident.
        if (appointments.Contains(CommanderAppointment, StringComparer.Ordinal)
            && await db.Participations.AsNoTracking().AnyAsync(p => p.IncidentId == incidentId && p.Appointments.Contains(CommanderAppointment) && !TerminalStates.Contains(p.State), cancellationToken).ConfigureAwait(false))
        {
            return ParticipationResult.Rejected(409, ParticipationReasonCodes.AppointmentTaken);
        }

        var now = Truncate(time.GetUtcNow());
        var record = new ParticipationRecord
        {
            Id = Guid.NewGuid(),
            IncidentId = incidentId,
            RequestId = request.RequestId,
            DisplayName = name,
            // FR-305 AC 1-2: a Casual searcher waits for approval, everyone else is joined.
            State = string.Equals(trustLevel, CasualLevel, StringComparison.Ordinal) ? ParticipationStates.PendingApproval : ParticipationStates.Joined,
            StateChangedAt = now,
            TrustLevel = trustLevel, // FR-513 AC 3, A-SRS-25 (default trained)
            Qualifications = qualifications,
            Appointments = appointments,
            // FR-304 AC 4: below the incident's low-battery setting at join raises the Warning in the creation transaction.
            LowBatteryAtJoinPct = request.BatteryPctAtJoin is { } joinBattery && joinBattery < incident.Settings.LowBatteryPct ? joinBattery : null,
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
            var winner = await db.Participations.AsNoTracking().SingleOrDefaultAsync(p => p.IncidentId == incidentId && p.RequestId == request.RequestId, cancellationToken).ConfigureAwait(false);
            if (winner is not null)
            {
                return ParticipationResult.Ok(ToParticipation(winner));
            }

            // No row with this request id: a concurrent request took the Incident Commander appointment (ADR-0025 rule 19).
            if (error.InnerException is PostgresException { ConstraintName: "ux_participations_incident_commander" })
            {
                return ParticipationResult.Rejected(409, ParticipationReasonCodes.AppointmentTaken);
            }

            throw;
        }

        return ParticipationResult.Ok(ToParticipation(record), 201);
    }

    public async Task<ParticipationResult> CheckOutAsync(Guid participationId, Guid eventId, string actor, CancellationToken cancellationToken)
    {
        var record = await db.Participations.AsNoTracking().SingleOrDefaultAsync(p => p.Id == participationId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return ParticipationResult.Rejected(404, ParticipationReasonCodes.NotFound);
        }

        if (ParticipationStates.IsTerminal(record.State))
        {
            return ParticipationResult.Ok(ToParticipation(record)); // a redelivered check-out
        }

        return await ChangeStateAsync(participationId, new ChangeParticipationStateRequest { TargetState = ParticipationStates.CheckedOut, ExpectedVersion = record.Version }, actor, eventId, cancellationToken).ConfigureAwait(false);
    }

    public Task<ParticipationResult> ChangeStateAsync(Guid participationId, ChangeParticipationStateRequest request, string changedBy, CancellationToken cancellationToken) =>
        ChangeStateAsync(participationId, request, changedBy, null, cancellationToken);

    private async Task<ParticipationResult> ChangeStateAsync(Guid participationId, ChangeParticipationStateRequest request, string changedBy, Guid? priorityEventId, CancellationToken cancellationToken)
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
        var incident = await incidents.FindAsync(record.IncidentId, cancellationToken).ConfigureAwait(false);
        if (incident is not { State: "open" })
        {
            return ParticipationResult.Rejected(422, IncidentReasonCodes.NotOpen);
        }

        // FR-307 AC 2: any other transition is rejected. This endpoint moves between joined, scanning, paused, and checked-out only; approval,
        // team membership, release, and removal have their own commands (ICD-004 sections 1.4, 1.14, 1.15).
        if (!StateEndpointTargets.Contains(request.TargetState, StringComparer.Ordinal)
            || !ParticipationStates.CanTransition(record.State, request.TargetState)
            || (request.TargetState != ParticipationStates.CheckedOut && record.State is ParticipationStates.PendingApproval or ParticipationStates.AwaitingTeam))
        {
            return ParticipationResult.Rejected(422, ParticipationReasonCodes.TransitionNotAllowed);
        }

        // FR-311 AC 1, FR-306 AC 1: a Casual participation scans only as a team member.
        if (request.TargetState == ParticipationStates.Scanning && record.State == ParticipationStates.Joined
            && string.Equals(record.TrustLevel, CasualLevel, StringComparison.Ordinal) && record.TeamId is null)
        {
            return ParticipationResult.Rejected(422, ParticipationReasonCodes.TeamRequired);
        }

        var now = Truncate(time.GetUtcNow());
        var previousState = record.State;
        if (SafetyTracking.Applies(incident) && SafetyTracking.Covers(request.TargetState))
        {
            SafetyTracking.Open(record, now); // FR-515 AC 2: a pause does not stop safety tracking
        }
        else
        {
            var windows = record.CollectionWindows.ToList();
            var isOpen = windows.Count > 0 && windows[^1].To is null;
            if (ParticipationStates.CollectsLocation(request.TargetState) && !isOpen)
            {
                windows.Add(new CollectionWindow { From = now }); // FR-515: a window opens when scanning starts
            }
            else if (!ParticipationStates.CollectsLocation(request.TargetState) && isOpen)
            {
                windows[^1] = windows[^1] with { To = now };
            }

            record.CollectionWindows = windows;
        }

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
            if (priorityEventId is { } eventId && request.TargetState == ParticipationStates.CheckedOut)
            {
                db.PendingCheckOutConfirmations.Add((record.IncidentId, record.Id, eventId));
            }

            var (teams, extraLogs) = ParticipationStates.IsTerminal(record.State) ? await LeftEffectsAsync(record, changedBy, now, cancellationToken).ConfigureAwait(false) : ([], []);
            await SaveWithEventAsync(record, isNew: false, now, changedBy, LogEntryTypes.ParticipationStateChanged, LogEntryDraft.ChangesData(("state", previousState, request.TargetState)), cancellationToken, null, teams, extraLogs).ConfigureAwait(false);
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


    public Task<ParticipationResult> ApproveAsync(Guid participationId, ApproveParticipationRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        return CommandAsync(participationId, request.ExpectedVersion, actor, LogEntryTypes.ParticipationApproved, null, (r, now) =>
        {
            if (r.State != ParticipationStates.PendingApproval)
            {
                return ParticipationReasonCodes.NotPending;
            }

            r.State = ParticipationStates.AwaitingTeam; // FR-305 AC 3
            return null;
        }, cancellationToken);
    }

    public Task<ParticipationResult> RejectAsync(Guid participationId, RejectParticipationRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var reason = request.Reason?.Trim();
        if (reason is { Length: 0 } or { Length: > 500 })
        {
            return Task.FromResult(ParticipationResult.Rejected(400, IncidentReasonCodes.SchemaInvalid));
        }

        return CommandAsync(participationId, request.ExpectedVersion, actor, LogEntryTypes.ParticipationRejected, reason, (r, now) =>
        {
            if (r.State != ParticipationStates.PendingApproval)
            {
                return ParticipationReasonCodes.NotPending;
            }

            End(r, ParticipationStates.Rejected, ParticipationStates.Rejected, now); // FR-305 AC 5
            return null;
        }, cancellationToken);
    }

    public Task<ParticipationResult> ReleaseAsync(Guid participationId, ReleaseParticipationRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        return CommandAsync(participationId, request.ExpectedVersion, actor, LogEntryTypes.ParticipationReleased, null, (r, now) =>
        {
            End(r, ParticipationStates.CheckedOut, "released", now); // FR-318 AC 1
            return null;
        }, cancellationToken);
    }

    public Task<ParticipationResult> RemoveAsync(Guid participationId, RemoveParticipationRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var reason = request.Reason?.Trim();
        if (reason is { Length: 0 } or { Length: > 500 })
        {
            return Task.FromResult(ParticipationResult.Rejected(400, IncidentReasonCodes.SchemaInvalid));
        }

        return CommandAsync(participationId, request.ExpectedVersion, actor, LogEntryTypes.ParticipationRemoved, reason, (r, now) =>
        {
            End(r, ParticipationStates.Removed, "removed", now); // FR-319 AC 2: endedAt stops telemetry acceptance
            return null;
        }, cancellationToken);
    }

    /// <summary>
    /// Ends what a blocked user takes part in (FR-113 AC 4, architecture section 8.4): collection stops, and the participant stays on the
    /// accountability list as "Blocked: not checked out" until marked. An unblock restores nothing (FR-113 AC 5).
    /// <paramref name="changedBefore"/> limits this to participations that predate an unblock.
    /// </summary>
    public async Task EndBlockedAsync(Guid userId, DateTimeOffset? changedBefore, CancellationToken cancellationToken)
    {
        var records = await db.Participations
            .Where(p => p.UserId == userId && !TerminalStates.Contains(p.State) && (changedBefore == null || p.StateChangedAt < changedBefore))
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        foreach (var record in records)
        {
            var now = Truncate(time.GetUtcNow());
            End(record, ParticipationStates.Removed, ParticipationStates.BlockedEndReason, now);
            record.StateChangedAt = now;
            record.ChangedBy = SystemActor;
            record.Version++;
            var (teams, logs) = await LeftEffectsAsync(record, SystemActor, now, cancellationToken).ConfigureAwait(false);
            await SaveWithEventAsync(record, isNew: false, now, SystemActor, LogEntryTypes.ParticipationRemoved,
                LogEntryDraft.DataOf(new { endReason = record.EndReason }), cancellationToken, logText: null, teams, logs).ConfigureAwait(false);
        }
    }

    public Task<ParticipationResult> MarkAccountedForAsync(Guid participationId, MarkAccountedForRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var note = request.Note?.Trim();
        if (string.IsNullOrEmpty(note) || note.Length > 1000)
        {
            return Task.FromResult(ParticipationResult.Rejected(400, IncidentReasonCodes.SchemaInvalid));
        }

        return CommandAsync(participationId, request.ExpectedVersion, actor, LogEntryTypes.ParticipationAccountedFor, note, (r, now) =>
        {
            if (r.State != ParticipationStates.Removed)
            {
                return ParticipationReasonCodes.NotRemoved;
            }

            if (r.AccountedForAt is not null)
            {
                return ParticipationReasonCodes.AlreadyAccountedFor;
            }

            r.AccountedForNote = note; // FR-212 AC 2
            r.AccountedForBy = actor;
            r.AccountedForAt = now;
            return null;
        }, cancellationToken, allowTerminal: true);
    }

    /// <summary>
    /// A management command (ICD-004 section 1.14): version check, terminal check, the change, its stream sequence, event, and log entry in one transaction.
    /// <paramref name="change"/> returns a reason code of a <c>422</c> rejection, or <see langword="null"/> after changing the record.
    /// </summary>
    private async Task<ParticipationResult> CommandAsync(
        Guid participationId, long expectedVersion, string actor, string logType, string? logText, Func<ParticipationRecord, DateTimeOffset, string?> change,
        CancellationToken cancellationToken, bool allowTerminal = false)
    {
        var record = await db.Participations.SingleOrDefaultAsync(p => p.Id == participationId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return ParticipationResult.Rejected(404, ParticipationReasonCodes.NotFound);
        }

        if (record.Version != expectedVersion)
        {
            return ParticipationResult.VersionConflict(Conflict(record)); // FR-709
        }

        if (await incidents.FindAsync(record.IncidentId, cancellationToken).ConfigureAwait(false) is not { State: "open" })
        {
            return ParticipationResult.Rejected(422, IncidentReasonCodes.NotOpen);
        }

        if (!allowTerminal && ParticipationStates.IsTerminal(record.State))
        {
            return ParticipationResult.Rejected(422, ParticipationReasonCodes.Terminal);
        }

        var now = Truncate(time.GetUtcNow());
        var rejection = change(record, now);
        if (rejection is not null)
        {
            db.ChangeTracker.Clear();
            return ParticipationResult.Rejected(422, rejection);
        }

        record.StateChangedAt = now;
        record.ChangedBy = actor;
        record.Version++;
        try
        {
            var (teams, extraLogs) = ParticipationStates.IsTerminal(record.State) ? await LeftEffectsAsync(record, actor, now, cancellationToken).ConfigureAwait(false) : ([], []);
            await SaveWithEventAsync(record, isNew: false, now, actor, logType, LogEntryDraft.EmptyData, cancellationToken, logText, teams, extraLogs).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            var current = await db.Participations.AsNoTracking().SingleAsync(p => p.Id == participationId, cancellationToken).ConfigureAwait(false);
            return ParticipationResult.VersionConflict(Conflict(current));
        }

        return ParticipationResult.Ok(ToParticipation(record));
    }

    /// <summary>Ends a participation: terminal state, end time (reports after it are rejected, FR-516), reason, closed collection window, team membership.</summary>
    internal static void End(ParticipationRecord r, string state, string endReason, DateTimeOffset now)
    {
        if (r.CollectionWindows.Count > 0 && r.CollectionWindows[^1].To is null)
        {
            var windows = r.CollectionWindows.ToList();
            windows[^1] = windows[^1] with { To = now }; // the kind stays: a safety window never becomes a scanning window
            r.CollectionWindows = windows;
        }

        r.State = state;
        r.EndedAt = now;
        r.EndReason = endReason;
        r.TeamId = null;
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
            TeamId = r.TeamId,
            TaskId = r.TaskId,
            Qualifications = r.Qualifications,
            Appointments = r.Appointments,
            EndReason = r.EndReason,
            IsAccountedFor = r.State == ParticipationStates.Removed ? r.AccountedForAt is not null : null,
            Version = r.Version,
        })];
    }

    private async Task SaveWithEventAsync(
        ParticipationRecord record, bool isNew, DateTimeOffset now, string actor, string logType, System.Text.Json.JsonElement logData, CancellationToken cancellationToken, string? logText = null,
        IReadOnlyList<TeamRecord>? teams = null, IReadOnlyList<LogEntryDraft>? extraLogs = null)
    {
        if (isNew)
        {
            db.Participations.Add(record);
        }

        var logs = new List<LogEntryDraft> { new(record.IncidentId, actor, logType, [new LogRef { Kind = "participation", Id = record.Id }], logData, logText) };
        logs.AddRange(extraLogs ?? []);
        await TeamService.CommitAsync(db, incidents, log, alerts, downlink, observers, time, [record], teams ?? [], logs, [], now, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>The effects of a participation that ended on its team: invitations withdrawn, a led team becomes leaderless (FR-314 AC 2).</summary>
    private async Task<(IReadOnlyList<TeamRecord> Teams, IReadOnlyList<LogEntryDraft> Logs)> LeftEffectsAsync(ParticipationRecord record, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var logs = new List<LogEntryDraft>();
        var cause = record.EndReason switch
        {
            "released" => "released",
            "removed" or ParticipationStates.BlockedEndReason => "removed",
            _ => "checked-out",
        };
        var teams = await TeamService.OnLeftAsync(db, record, cause, actor, now, logs, cancellationToken).ConfigureAwait(false);
        return (teams, logs);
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
                UserId = r.UserId,
                DisplayName = r.DisplayName,
                State = r.State,
                StateChangedAt = r.StateChangedAt,
                TrustLevel = r.TrustLevel,
                IsSimulated = r.IsSimulated,
                CollectionWindows = [.. r.CollectionWindows],
                EndedAt = r.EndedAt,
                EndReason = r.EndReason,
                CreatedBy = r.CreatedBy,
                TeamId = r.TeamId,
                TaskId = r.TaskId,
                Qualifications = r.Qualifications,
                Appointments = r.Appointments,
                AccountedFor = r.AccountedForAt is { } at ? new ParticipationAccountedForEvent { By = r.AccountedForBy!, At = at } : null,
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
        Qualifications = r.Qualifications,
        Appointments = r.Appointments,
        TeamId = r.TeamId,
        TaskId = r.TaskId,
        EndReason = r.EndReason,
        AccountedFor = r.AccountedForAt is { } at ? new ParticipationAccountedFor { Note = r.AccountedForNote!, By = r.AccountedForBy!, At = at } : null,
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
