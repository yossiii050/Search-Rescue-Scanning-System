using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Sar.Messaging;
using Sar.Operations.Kernel;

namespace Sar.Operations.Api;

/// <summary>
/// Creates the JetStream stream of the events <c>operations</c> publishes. It retries until NATS answers, so the service starts
/// and serves while NATS is down (NFR-803); the outbox keeps the events until the stream exists.
/// </summary>
internal sealed partial class StreamBootstrap(IEventBus bus, ILogger<StreamBootstrap> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var delay = TimeSpan.FromSeconds(1);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.Identity, StreamDefinition.SubjectVault, StreamDefinition.IdentityContact], stoppingToken).ConfigureAwait(false);
                return;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception error)
            {
                LogWaiting(error, delay);
                try
                {
                    await Task.Delay(delay, stoppingToken).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    return;
                }

                delay = TimeSpan.FromSeconds(Math.Min(delay.TotalSeconds * 2, 30));
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Event bus not ready; retrying in {Delay}")]
    private partial void LogWaiting(Exception error, TimeSpan delay);
}

/// <summary>Readiness: the database answers. NATS is deliberately not part of readiness (NFR-803).</summary>
internal sealed class DatabaseHealthCheck(IServiceScopeFactory scopes) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken = default)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<KernelDbContext>();
            return await db.Database.CanConnectAsync(cancellationToken).ConfigureAwait(false)
                ? HealthCheckResult.Healthy()
                : HealthCheckResult.Unhealthy("database unreachable");
        }
        catch (Exception error)
        {
            return HealthCheckResult.Unhealthy("database unreachable", error);
        }
    }
}
