using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using Sar.Messaging.Outbox;
using Sar.Operations.Kernel;
using Sar.Operations.Participation.Contracts;

namespace Sar.Operations.Participation;

/// <summary>The Participation module's public face for the Tasking module (ADR-0024 rules 10, 12).</summary>
internal sealed class ParticipationTaskingService(ParticipationDbContext db, TimeProvider time) : IParticipationTasking
{
    public async Task<WorkingParticipation?> GetAsync(Guid participationId, CancellationToken cancellationToken)
    {
        var record = await db.Participations.AsNoTracking().SingleOrDefaultAsync(p => p.Id == participationId, cancellationToken).ConfigureAwait(false);
        return record is null ? null : ToWorking(record);
    }

    public async Task<IReadOnlyList<WorkingParticipation>> ListTeamMembersAsync(Guid teamId, CancellationToken cancellationToken)
    {
        var records = await db.Participations.AsNoTracking()
            .Where(p => p.TeamId == teamId && !ParticipationStates.TerminalStates.Contains(p.State))
            .OrderBy(p => p.DisplayName).ThenBy(p => p.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        return [.. records.Select(ToWorking)];
    }

    public async Task SetTaskAsync(DbContext unitOfWork, IReadOnlyCollection<Guid> participationIds, Guid? taskId, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(unitOfWork);
        ArgumentNullException.ThrowIfNull(participationIds);
        if (participationIds.Count == 0)
        {
            return;
        }

        var transaction = unitOfWork.Database.CurrentTransaction
            ?? throw new InvalidOperationException("The task of a participation is set inside the transaction of the Tasking change.");

        // The same connection and transaction as the Tasking change: participation rows, stream sequences, and events commit or roll back with it.
        await using var context = new ParticipationDbContext(new DbContextOptionsBuilder<ParticipationDbContext>()
            .UseNpgsql((NpgsqlConnection)unitOfWork.Database.GetDbConnection(), o => o.MigrationsHistoryTable("__ef_migrations", ParticipationDbContext.Schema))
            .Options);
        await context.Database.UseTransactionAsync(transaction.GetDbTransaction(), cancellationToken).ConfigureAwait(false);

        var ids = participationIds.ToArray();
        var rows = await context.Participations.Where(p => ids.Contains(p.Id) && !ParticipationStates.TerminalStates.Contains(p.State) && p.TaskId != taskId)
            .OrderBy(p => p.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        foreach (var row in rows)
        {
            row.TaskId = taskId;
            row.ChangedBy = actor;
            row.Version++;
            var seq = await OperationsSequence.NextAsync(context, row.IncidentId, cancellationToken).ConfigureAwait(false);
            context.AddToOutbox(ParticipationService.UpdatedEvent(row, seq, now), time);
            await context.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }
    }

    private static WorkingParticipation ToWorking(ParticipationRecord r) => new(r.Id, r.IncidentId, r.State, r.TrustLevel, r.IsSimulated, r.TeamId, r.TaskId);
}
