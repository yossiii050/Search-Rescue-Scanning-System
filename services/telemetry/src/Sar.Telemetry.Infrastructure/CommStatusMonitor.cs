using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Telemetry.Core;

namespace Sar.Telemetry.Infrastructure;

/// <summary>
/// Evaluates the communication status of every participant against the per-incident T1 and T2 (FR-511). A change is committed with its
/// stream sequence and its <c>comm-status-changed</c> event in one transaction. Nothing is ever removed (FR-511); participations that ended
/// (checked out, removed) are not evaluated. The clock is the injected <see cref="TimeProvider"/>.
/// </summary>
internal sealed class CommStatusEvaluator(TelemetryDbContext db, IOptions<TelemetryDefaultsOptions> defaults, TimeProvider time)
{
    /// <summary>One evaluation pass; returns the number of status changes committed.</summary>
    public async Task<int> RunOnceAsync(CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow();
        var candidates = await (
            from s in db.ParticipantStates.AsNoTracking()
            join p in db.Participations.AsNoTracking() on s.ParticipationId equals p.Id
            where s.LastDataReceivedAt != null && p.EndedAt == null
            select new { s.ParticipationId, s.IncidentId, s.CommStatus, s.BatteryCriticalActive, LastData = s.LastDataReceivedAt!.Value, s.PositionLat, s.PositionLon, s.PositionAccuracyM })
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var settingsByIncident = new Dictionary<Guid, IncidentTelemetrySettings>();
        var changes = 0;
        foreach (var candidate in candidates)
        {
            if (!settingsByIncident.TryGetValue(candidate.IncidentId, out var settings))
            {
                settings = (await db.Incidents.AsNoTracking().Where(i => i.Id == candidate.IncidentId).Select(i => i.Settings).SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false))
                    ?? defaults.Value.ToSettings();
                settingsByIncident[candidate.IncidentId] = settings;
            }

            var status = CommStatusRule.Classify(now, candidate.LastData, settings, candidate.BatteryCriticalActive);
            if (string.Equals(status, candidate.CommStatus, StringComparison.Ordinal))
            {
                continue;
            }

            if (await TryChangeAsync(candidate.ParticipationId, candidate.IncidentId, candidate.CommStatus, status, candidate.LastData, now,
                    candidate is { PositionLat: { } lat, PositionLon: { } lon, PositionAccuracyM: { } accuracy } ? new PriorityPosition { Lat = lat, Lon = lon, HorizontalAccuracyM = accuracy } : null, cancellationToken).ConfigureAwait(false))
            {
                changes++;
            }
        }

        return changes;
    }

    private async Task<bool> TryChangeAsync(Guid participation, Guid incident, string from, string to, DateTimeOffset lastData, DateTimeOffset now, PriorityPosition? position, CancellationToken cancellationToken)
    {
        db.ChangeTracker.Clear();
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);

        // The update only applies if the row is still as it was evaluated: new data (which also clears the status) wins over a stale evaluation.
        var updated = await db.ParticipantStates
            .Where(s => s.ParticipationId == participation && s.CommStatus == from && s.LastDataReceivedAt == lastData)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.CommStatus, to), cancellationToken).ConfigureAwait(false);
        if (updated == 0)
        {
            await transaction.RollbackAsync(cancellationToken).ConfigureAwait(false);
            return false;
        }

        var seq = await TelemetrySequence.NextAsync(db, incident, cancellationToken).ConfigureAwait(false);
        db.AddToOutbox(TelemetryEvents.CommStatusChanged(incident, participation, to, from, lastData, seq, now, position), time);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        return true;
    }
}

/// <summary>Runs <see cref="CommStatusEvaluator"/> on a timer of the injected <see cref="TimeProvider"/>.</summary>
internal sealed partial class CommStatusMonitor(IServiceScopeFactory scopes, IOptions<MonitoringOptions> options, TimeProvider time, ILogger<CommStatusMonitor> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var interval = TimeSpan.FromSeconds(options.Value.CheckIntervalSec);
        using var timer = new PeriodicTimer(interval, time);
        while (await WaitAsync(timer, stoppingToken).ConfigureAwait(false))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<CommStatusEvaluator>().RunOnceAsync(stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception error)
            {
                LogFailed(error); // the database is unavailable: the next tick tries again
            }
        }
    }

    private static async Task<bool> WaitAsync(PeriodicTimer timer, CancellationToken cancellationToken)
    {
        try
        {
            return await timer.WaitForNextTickAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (OperationCanceledException)
        {
            return false;
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The communication status check failed; trying again at the next tick")]
    private partial void LogFailed(Exception error);
}
