using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Kernel;

namespace Sar.Operations.Participation;

/// <summary>
/// Safety tracking (FR-515, ICD-004 section 1.23): after the end of the search or a disconnect, location is collected for every admitted participant
/// until check-out. It is recorded as a collection window of kind <c>safety</c>, which coverage does not count.
/// </summary>
internal static class SafetyTracking
{
    public const string Kind = "safety";

    public static bool Applies(IncidentInfo? incident) => incident is not null && (incident.SearchEnded || incident.Disconnected);

    /// <summary>Admitted and not ended. A join request that waits for approval is not a participant yet (OQ-217).</summary>
    public static bool Covers(string state) =>
        state is ParticipationStates.AwaitingTeam or ParticipationStates.Joined or ParticipationStates.Scanning or ParticipationStates.Paused;

    /// <summary>Closes an open scanning window and opens a safety window. Does nothing when a safety window is already open.</summary>
    public static bool Open(ParticipationRecord record, DateTimeOffset now)
    {
        var windows = record.CollectionWindows.ToList();
        if (windows.Count > 0 && windows[^1].To is null)
        {
            if (windows[^1].Kind == Kind)
            {
                return false;
            }

            windows[^1] = windows[^1] with { To = now };
        }

        windows.Add(new CollectionWindow { From = now, Kind = Kind });
        record.CollectionWindows = windows;
        return true;
    }
}

/// <summary>Starts safety tracking in the transaction of the end of the search or of the disconnect.</summary>
internal sealed class SafetyTrackingHook(TimeProvider time) : IIncidentEndSearchHook, IIncidentDisconnectHook
{
    public Task OnSearchEndedAsync(DbContext unitOfWork, Guid incidentId, string actor, DateTimeOffset now, CancellationToken cancellationToken) =>
        StartAsync(unitOfWork, incidentId, actor, now, cancellationToken);

    public Task OnDisconnectedAsync(DbContext unitOfWork, Guid incidentId, string actor, DateTimeOffset now, CancellationToken cancellationToken) =>
        StartAsync(unitOfWork, incidentId, actor, now, cancellationToken);

    private async Task StartAsync(DbContext unitOfWork, Guid incidentId, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(unitOfWork);
        var transaction = unitOfWork.Database.CurrentTransaction
            ?? throw new InvalidOperationException("Safety tracking starts inside the transaction of the incident change.");
        await using var context = new ParticipationDbContext(new DbContextOptionsBuilder<ParticipationDbContext>()
            .UseNpgsql((NpgsqlConnection)unitOfWork.Database.GetDbConnection(), o => o.MigrationsHistoryTable("__ef_migrations", ParticipationDbContext.Schema))
            .Options);
        await context.Database.UseTransactionAsync(transaction.GetDbTransaction(), cancellationToken).ConfigureAwait(false);

        var rows = await context.Participations
            .Where(p => p.IncidentId == incidentId && !ParticipationStates.TerminalStates.Contains(p.State))
            .OrderBy(p => p.Id).ToListAsync(cancellationToken).ConfigureAwait(false);
        foreach (var row in rows)
        {
            if (!SafetyTracking.Covers(row.State) || !SafetyTracking.Open(row, now))
            {
                continue;
            }

            row.ChangedBy = actor;
            row.Version++;
            var seq = await OperationsSequence.NextAsync(context, incidentId, cancellationToken).ConfigureAwait(false);
            context.AddToOutbox(ParticipationService.UpdatedEvent(row, seq, now), time);
            await context.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }
    }
}
