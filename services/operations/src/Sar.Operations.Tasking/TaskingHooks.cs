using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Operations.Alerts.Contracts;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Incident.Contracts;
using Sar.Operations.Participation.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Tasking;

/// <summary>
/// Reacts in the Participation module's transaction (ADR-0024 rule 12, FR-407 AC 1, FR-411): it opens a second Tasking context on the same connection and
/// transaction, as the Participation module does for the close of an incident, so both modules' rows commit together.
/// </summary>
internal sealed class TaskingParticipationObserver(IParticipationTasking participation, IEventLog log, IAlerts alerts, IDownlink downlink, IServiceProvider services, TimeProvider time) : IParticipationObserver
{
    public async Task<IReadOnlyDictionary<Guid, Guid?>> OnChangedAsync(DbContext unitOfWork, IReadOnlyList<ParticipationChange> changes, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(unitOfWork);
        await using var context = TaskingUnit.Open(unitOfWork);
        var engine = new AssignmentEngine(context, participation, log, alerts, downlink, services.GetRequiredService<ITeamDirectory>(), time) /* resolved here: the directory depends on modules that reach these hooks (cycle) */;
        var overrides = await engine.OnParticipationsChangedAsync(changes, actor, now, cancellationToken).ConfigureAwait(false);
        if (engine.Changed.Count > 0)
        {
            await engine.SaveAsync(actor, now, cancellationToken).ConfigureAwait(false);
        }

        return overrides;
    }
}

/// <summary>FR-211 AC 1: in the end-search transaction every reported task is closed and every other non-terminal task is suspended (ADR-0024 rule 16).</summary>
internal sealed class TaskingEndSearchHook(IParticipationTasking participation, IEventLog log, IAlerts alerts, IDownlink downlink, IServiceProvider services, TimeProvider time) : IIncidentEndSearchHook
{
    public async Task OnSearchEndedAsync(DbContext unitOfWork, Guid incidentId, string actor, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(unitOfWork);
        await using var context = TaskingUnit.Open(unitOfWork);
        var engine = new AssignmentEngine(context, participation, log, alerts, downlink, services.GetRequiredService<ITeamDirectory>(), time) /* resolved here: the directory depends on modules that reach these hooks (cycle) */;
        await engine.EndSearchAsync(incidentId, actor, now, cancellationToken).ConfigureAwait(false);
        await engine.SaveAsync(actor, now, cancellationToken).ConfigureAwait(false);
    }
}

internal static class TaskingUnit
{
    /// <summary>A Tasking context on the connection and transaction of another module's unit of work.</summary>
    public static TaskingDbContext Open(DbContext unitOfWork)
    {
        var transaction = unitOfWork.Database.CurrentTransaction
            ?? throw new InvalidOperationException("The Tasking change runs inside the transaction of the other module's change.");
        var context = new TaskingDbContext(new DbContextOptionsBuilder<TaskingDbContext>()
            .UseNpgsql((NpgsqlConnection)unitOfWork.Database.GetDbConnection(), o => o.MigrationsHistoryTable("__ef_migrations", TaskingDbContext.Schema))
            .Options);
        context.Database.UseTransaction(transaction.GetDbTransaction());
        return context;
    }
}

/// <summary>
/// Keeps the coverage % of each task from <c>sar.coverage.updated.v1</c> (ICD-004 section 2.10, ADR-0024 rule 14): only <c>stats.tasks</c>, latest by stream
/// sequence, idempotent. A durable consumer per service reads the COVERAGE stream.
/// </summary>
internal sealed partial class CoverageStatsConsumer(IServiceScopeFactory scopes, IEventBus bus, ILogger<CoverageStatsConsumer> logger) : BackgroundService
{
    public const string Durable = "operations-coverage-tasks";
    public const string EventType = "sar.coverage.updated.v1";

    [LoggerMessage(Level = LogLevel.Warning, Message = "The coverage statistics consumer stopped; retrying")]
    private static partial void Stopped(ILogger logger, Exception exception);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var options = new EventConsumerOptions("COVERAGE", Durable, ["sar.coverage.updated.*"]) { MaxDeliver = 100 };
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await bus.ConsumeAsync(options, HandleAsync, stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception)
            {
                Stopped(logger, exception);
                await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken).ConfigureAwait(false);
            }
        }
    }

    internal async ValueTask HandleAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        if (envelope.Type != EventType || envelope.StreamSeq is not { } seq)
        {
            return;
        }

        CoverageUpdatedData? data;
        try
        {
            data = JsonSerializer.Deserialize<CoverageUpdatedData>(envelope.Data.GetRawText(), ContractJson.Options);
        }
        catch (JsonException)
        {
            return; // unreadable: can never be applied
        }

        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TaskingDbContext>();
        foreach (var entry in data?.Stats.Tasks ?? [])
        {
            if (!entry.TryGetProperty("taskId", out var idElement) || !idElement.TryGetGuid(out var taskId)
                || !entry.TryGetProperty("coveredPct", out var pctElement) || !pctElement.TryGetDouble(out var pct))
            {
                continue; // an entry outside the contract can never be applied: skip it instead of redelivering the event
            }

            // Upsert, keeping the newest sequence: replays and redeliveries are no-ops.
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"""
                INSERT INTO tasking.task_coverage (task_id, incident_id, covered_pct, seq) VALUES ({taskId}, {envelope.IncidentId}, {pct}, {seq})
                ON CONFLICT (task_id) DO UPDATE SET covered_pct = EXCLUDED.covered_pct, seq = EXCLUDED.seq WHERE tasking.task_coverage.seq < EXCLUDED.seq
                """,
                cancellationToken).ConfigureAwait(false);
        }
    }
}
