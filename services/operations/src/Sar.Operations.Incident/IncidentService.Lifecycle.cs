using Microsoft.EntityFrameworkCore;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;

namespace Sar.Operations.Incident;

/// <summary>End of search, accountability, and close (FR-211 subset, FR-212, FR-213, FR-214; ICD-004 section 1.11).</summary>
internal sealed partial class IncidentService
{
    public async Task<IncidentChangeResult> EndSearchAsync(Guid incidentId, EndSearchRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var record = await db.Incidents.SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return IncidentChangeResult.Rejected(404, IncidentReasonCodes.NotFound);
        }

        if (record.Version != request.ExpectedVersion)
        {
            return IncidentChangeResult.VersionConflict(Conflict(record));
        }

        if (!string.Equals(record.State, OpenState, StringComparison.Ordinal))
        {
            return IncidentChangeResult.Rejected(422, IncidentReasonCodes.NotOpen);
        }

        if (record.SearchEndedAt is not null)
        {
            return IncidentChangeResult.Rejected(422, IncidentReasonCodes.AlreadyDemobilizing);
        }

        // FR-211 AC 1 (tasks closed or suspended, Sprint 6) and AC 2 (critical broadcast, Sprint 7) are added here, in the same transaction.
        record.SearchEndedAt = Truncate(time.GetUtcNow());
        return await CommitChangeAsync(record, actor, LogEntryTypes.SearchEnded, [], cancellationToken, endSearch: true).ConfigureAwait(false);
    }

    public async Task<IncidentChangeResult> DisconnectAsync(Guid incidentId, DisconnectIncidentRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var record = await db.Incidents.SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return IncidentChangeResult.Rejected(404, IncidentReasonCodes.NotFound);
        }

        if (record.Version != request.ExpectedVersion)
        {
            return IncidentChangeResult.VersionConflict(Conflict(record));
        }

        if (!string.Equals(record.State, OpenState, StringComparison.Ordinal))
        {
            return IncidentChangeResult.Rejected(422, IncidentReasonCodes.NotOpen);
        }

        if (record.DisconnectedAt is not null)
        {
            return IncidentChangeResult.Rejected(422, IncidentReasonCodes.AlreadyDisconnected);
        }

        record.DisconnectedAt = Truncate(time.GetUtcNow());
        return await CommitChangeAsync(record, actor, LogEntryTypes.IncidentDisconnected, [], cancellationToken, disconnect: true).ConfigureAwait(false);
    }

    public async Task<IncidentChangeResult> CloseAsync(Guid incidentId, CloseIncidentRequest request, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var record = await db.Incidents.SingleOrDefaultAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            return IncidentChangeResult.Rejected(404, IncidentReasonCodes.NotFound);
        }

        var outcomeText = string.IsNullOrWhiteSpace(request.OutcomeText) ? null : request.OutcomeText.Trim();
        var reason = request.Override?.Reason?.Trim();
        if (string.IsNullOrEmpty(request.Outcome) || (outcomeText?.Length > 1000)
            || (request.Override is not null && (string.IsNullOrEmpty(reason) || reason.Length > 1000))) // FR-213 AC 2: a reason is mandatory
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

        if (!_options.Catalogs.IncidentOutcomes.Contains(request.Outcome, StringComparer.Ordinal))
        {
            return IncidentChangeResult.CodeUnknown("outcome", request.Outcome);
        }

        // FR-213 AC 1: a non-empty accountability list rejects the close, unless it is overridden with a reason.
        var unaccounted = await participations.ListAsync(incidentId, cancellationToken).ConfigureAwait(false);
        if (request.Override is null && unaccounted.Count > 0)
        {
            return IncidentChangeResult.NotAccounted(new AccountabilityNotEmptyData
            {
                Unaccounted = [.. unaccounted.Select(u => new UnaccountedParticipation { ParticipationId = u.ParticipationId, DisplayName = u.DisplayName })],
            });
        }

        var now = Truncate(time.GetUtcNow());
        record.State = "closed";
        record.ClosedAt = now;
        record.Outcome = request.Outcome;
        record.OutcomeText = outcomeText;
        record.ChangedAt = now;
        record.ChangedBy = actor;
        record.Version++;
        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
            db.AddToOutbox(UpdatedEvent(record, await OperationsSequence.NextAsync(db, record.Id, cancellationToken).ConfigureAwait(false), now), time);
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);

            // FR-214: every non-terminal participation ends with the incident, in the same transaction.
            var ended = await participations.EndAllAsync(db, record.Id, now, actor, cancellationToken).ConfigureAwait(false);

            // ADR-0025 rule 3: every open alert of the incident is resolved with cause incident-closed, in the same transaction.
            foreach (var hook in closeHooks)
            {
                await hook.OnClosedAsync(db, record.Id, actor, now, cancellationToken).ConfigureAwait(false);
            }

            var incidentRef = new LogRef { Kind = "incident", Id = record.Id };
            await log.AppendAsync(
                db,
                new LogEntryDraft(record.Id, actor, LogEntryTypes.IncidentClosed, [incidentRef],
                    LogEntryDraft.DataOf(outcomeText is null ? new { outcome = record.Outcome } : new { outcome = record.Outcome, outcomeText })),
                cancellationToken).ConfigureAwait(false);
            if (request.Override is not null)
            {
                // FR-213 AC 3: the override is logged with its reason and the list of those who were not accounted for.
                await log.AppendAsync(
                    db,
                    new LogEntryDraft(record.Id, actor, LogEntryTypes.IncidentCloseOverridden,
                        [incidentRef, .. unaccounted.Select(e => new LogRef { Kind = "participation", Id = e.ParticipationId })],
                        LogEntryDraft.DataOf(new { reason, unaccounted = unaccounted.Select(e => new { participationId = e.ParticipationId, displayName = e.DisplayName }) })),
                    cancellationToken).ConfigureAwait(false);
            }

            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            // Another writer changed the incident or a participation between the read and the commit: nothing was closed.
            db.ChangeTracker.Clear();
            var current = await db.Incidents.AsNoTracking().SingleAsync(i => i.Id == incidentId, cancellationToken).ConfigureAwait(false);
            return IncidentChangeResult.VersionConflict(Conflict(current));
        }

        return IncidentChangeResult.Ok(ToSummary(record));
    }
}
