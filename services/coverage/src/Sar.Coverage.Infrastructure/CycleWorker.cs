using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Sar.Coverage.Infrastructure;

/// <summary>
/// Runs the processing cycle (ADR-0018 rule 13): every interval it runs at most one cycle for each incident that has dirty buckets, gaps waiting to be
/// published, or a changed search area. The state lives in the database, so the worker can start at any time and a restart loses nothing; it does not
/// depend on NATS (NFR-803): the events wait in the outbox.
/// </summary>
internal sealed partial class CycleWorker(IServiceScopeFactory scopes, IOptions<CoverageOptions> options, ILogger<CycleWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(options.Value.CycleIntervalSec));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false))
            {
                await TickAsync(stoppingToken).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // stopping
        }
    }

    private async Task TickAsync(CancellationToken cancellationToken)
    {
        List<Guid> incidents;
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<CoverageDbContext>();
            var marked = await db.DirtyBuckets.AsNoTracking().Select(m => m.IncidentId).Distinct().ToListAsync(cancellationToken).ConfigureAwait(false);
            var waiting = await db.Aggregates.AsNoTracking().Where(a => a.GapsDirty || a.NeedsRefresh).Select(a => a.IncidentId).ToListAsync(cancellationToken).ConfigureAwait(false);
            incidents = [.. marked.Union(waiting)];
        }
        catch (Exception error) when (!cancellationToken.IsCancellationRequested)
        {
            LogDatabaseNotReady(error); // the database may not be reachable yet
            return;
        }

        foreach (var incident in incidents)
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<CoverageCycle>().RunAsync(incident, cancellationToken).ConfigureAwait(false);
            }
            catch (Exception error) when (!cancellationToken.IsCancellationRequested)
            {
                LogCycleFailed(error, incident); // the marks are still there: the next tick retries
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The coverage database is not ready; the cycle waits")]
    private partial void LogDatabaseNotReady(Exception error);

    [LoggerMessage(Level = LogLevel.Error, Message = "The coverage cycle of incident {IncidentId} failed; it is retried")]
    private partial void LogCycleFailed(Exception error, Guid incidentId);
}
