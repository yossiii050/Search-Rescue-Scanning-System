using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using Sar.Authorization.Identity;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Kernel;
using Sar.Operations.Participation.Contracts;

namespace Sar.Operations.Participation;

/// <summary>
/// Accountability (FR-212) and the closing of every participation with the incident (FR-214). It has no dependency on the Incident module, so the Incident
/// module can use it without a cycle with <see cref="ParticipationService"/>.
/// </summary>
internal sealed class ParticipationAccountability(ParticipationDbContext db, IEventLog log, IIdentityStore identity, TimeProvider time) : IParticipationAccountability
{
    public const string IncidentClosed = "incident-closed";

    public async Task<IReadOnlyList<AccountabilityItem>> ListAsync(Guid incidentId, CancellationToken cancellationToken)
    {
        var rows = await db.Participations.AsNoTracking()
            .Where(p => p.IncidentId == incidentId
                && (!ParticipationStates.TerminalStates.Contains(p.State) || (p.State == ParticipationStates.Removed && p.AccountedForAt == null))) // FR-212 AC 2
            .OrderBy(p => p.DisplayName).ThenBy(p => p.Id).ToListAsync(cancellationToken).ConfigureAwait(false);

        // FR-212 AC 3: the phone is added to this read only; the items written to the event log never carry it (NFR-702).
        var userIds = rows.Where(r => r is { IsSimulated: false, UserId: not null }).Select(r => r.UserId!.Value).Distinct().ToArray();
        var phones = await db.UserContacts.AsNoTracking().Where(c => userIds.Contains(c.UserId))
            .ToDictionaryAsync(c => c.UserId, c => c.Phone, cancellationToken).ConfigureAwait(false);
        var items = new List<AccountabilityItem>(rows.Count);
        foreach (var row in rows)
        {
            var user = row is { IsSimulated: false, UserId: { } id } ? await identity.GetAsync(id, cancellationToken).ConfigureAwait(false) : null;
            var blocked = user is { IsBlocked: true } && row.State != ParticipationStates.Removed;

            // FR-113 AC 4 and FR-212 AC 2: a blocked participant stays listed until marked for this block.
            if (blocked && row.AccountedForUserVersion == user!.Version)
            {
                continue;
            }

            var item = ToItem(row, row.UserId is { } userId && !row.IsSimulated ? phones.GetValueOrDefault(userId) : null);
            items.Add(blocked ? item with { Blocked = true } : item);
        }

        return items;
    }

    public async Task<IReadOnlyList<AccountabilityItem>> EndAllAsync(DbContext unitOfWork, Guid incidentId, DateTimeOffset closedAt, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(unitOfWork);
        var transaction = unitOfWork.Database.CurrentTransaction
            ?? throw new InvalidOperationException("Participations are ended inside the transaction of the incident close.");

        // The same connection and transaction as the incident close: participations, events, and entries commit or roll back with it.
        await using var context = new ParticipationDbContext(new DbContextOptionsBuilder<ParticipationDbContext>()
            .UseNpgsql((NpgsqlConnection)unitOfWork.Database.GetDbConnection(), o => o.MigrationsHistoryTable("__ef_migrations", ParticipationDbContext.Schema))
            .Options);
        await context.Database.UseTransactionAsync(transaction.GetDbTransaction(), cancellationToken).ConfigureAwait(false);

        var rows = await context.Participations
            .Where(p => p.IncidentId == incidentId && !ParticipationStates.TerminalStates.Contains(p.State))
            .OrderBy(p => p.DisplayName).ThenBy(p => p.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        var ended = new List<AccountabilityItem>(rows.Count);
        foreach (var row in rows)
        {
            ended.Add(ToItem(row, null));
            var previous = row.State;
            if (row.CollectionWindows.Count > 0 && row.CollectionWindows[^1].To is null)
            {
                var windows = row.CollectionWindows.ToList();
                windows[^1] = windows[^1] with { To = closedAt };
                row.CollectionWindows = windows;
            }

            row.State = ParticipationStates.CheckedOut;
            row.StateChangedAt = closedAt;
            row.EndedAt = closedAt; // FR-214 AC 3: reports after it are rejected
            row.EndReason = IncidentClosed;
            row.ChangedBy = actor;
            row.Version++;
            var seq = await OperationsSequence.NextAsync(context, incidentId, cancellationToken).ConfigureAwait(false);
            context.AddToOutbox(ParticipationService.UpdatedEvent(row, seq, closedAt), time);
            await context.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            await log.AppendAsync(
                context,
                new LogEntryDraft(incidentId, actor, LogEntryTypes.ParticipationStateChanged, [new LogRef { Kind = "participation", Id = row.Id }],
                    LogEntryDraft.DataOf(new { changes = new[] { new { field = "state", old = previous, @new = ParticipationStates.CheckedOut } }, endReason = IncidentClosed })),
                cancellationToken).ConfigureAwait(false);
        }

        return ended;
    }

    private static AccountabilityItem ToItem(ParticipationRecord r, string? phone) => new()
    {
        ParticipationId = r.Id,
        DisplayName = r.DisplayName,
        State = r.State,
        IsSimulated = r.IsSimulated,
        TeamId = r.TeamId, // FR-212 AC 3
        EndReason = r.State == ParticipationStates.Removed ? r.EndReason : null,
        Phone = phone,
    };
}
