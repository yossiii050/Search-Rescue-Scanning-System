using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Sar.Messaging.Outbox;

/// <summary>
/// Publishes the outbox of one <typeparamref name="TContext"/> through <see cref="IEventBus"/> (ADR-0003 rule 2).
/// Events leave in ascending <see cref="OutboxMessage.Seq"/>; the first failure stops the batch, so order is kept
/// and a retry starts at the failed event. A relay holds a row lock on its batch, so several replicas never publish
/// the same event at the same time or out of order. Delivery is at-least-once: a crash between publish and "mark sent"
/// publishes the event again, which JetStream drops by its id.
/// </summary>
public sealed partial class OutboxRelay<TContext>(
    IServiceScopeFactory scopes,
    IEventBus bus,
    IOptions<OutboxRelayOptions> options,
    TimeProvider time,
    ILogger<OutboxRelay<TContext>> logger) : BackgroundService
    where TContext : DbContext
{
    private readonly OutboxRelayOptions _options = options.Value;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var backoff = TimeSpan.Zero;
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                var result = await RunOnceAsync(stoppingToken).ConfigureAwait(false);
                backoff = result.Failed ? NextBackoff(backoff) : TimeSpan.Zero;
                var wait = result.Failed ? backoff : (result.Published == _options.BatchSize ? TimeSpan.Zero : _options.PollInterval);
                if (wait > TimeSpan.Zero)
                {
                    await Task.Delay(wait, time, stoppingToken).ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception error)
            {
                // The database is unavailable or similar: keep trying, never crash the host.
                LogRelayError(error);
                backoff = NextBackoff(backoff);
                await Task.Delay(backoff, time, stoppingToken).ConfigureAwait(false);
            }
        }
    }

    /// <summary>Publishes one batch. Public so tests and tools can drive the relay deterministically.</summary>
    public async Task<OutboxRunResult> RunOnceAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<TContext>();
        await using var transaction = await context.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);

        var batch = await context.Set<OutboxMessage>()
            .FromSqlRaw($"SELECT * FROM {OutboxExtensions.TableName} WHERE sent_at IS NULL ORDER BY seq LIMIT {{0}} FOR UPDATE", _options.BatchSize)
            .OrderBy(m => m.Seq)
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var published = 0;
        var failed = false;
        foreach (var message in batch)
        {
            try
            {
                var envelope = JsonSerializer.Deserialize<EventEnvelope>(message.Payload, EventEnvelope.Json)
                    ?? throw new JsonException("Empty outbox payload.");
                await bus.PublishAsync(envelope, cancellationToken).ConfigureAwait(false);
                message.SentAt = time.GetUtcNow();
                message.LastError = null;
                published++;
            }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                message.Attempts++;
                message.LastError = error.Message.Length > 500 ? error.Message[..500] : error.Message;
                LogPublishFailed(error, message.Id, message.Attempts);
                failed = true;
                break;
            }
        }

        await context.SaveChangesAsync(CancellationToken.None).ConfigureAwait(false);
        await transaction.CommitAsync(CancellationToken.None).ConfigureAwait(false);
        return new OutboxRunResult(published, failed);
    }

    private TimeSpan NextBackoff(TimeSpan current)
    {
        var next = current == TimeSpan.Zero ? _options.InitialBackoff : TimeSpan.FromTicks(Math.Min(current.Ticks * 2, _options.MaxBackoff.Ticks));
        var jitter = 1 + ((Random.Shared.NextDouble() * 0.4) - 0.2); // +-20%
        return TimeSpan.FromTicks((long)(next.Ticks * jitter));
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Outbox event {EventId} could not be published (attempt {Attempts}); will retry")]
    private partial void LogPublishFailed(Exception error, Guid eventId, int attempts);

    [LoggerMessage(Level = LogLevel.Error, Message = "Outbox relay failed; will retry")]
    private partial void LogRelayError(Exception error);
}

/// <summary>Result of one relay pass.</summary>
/// <param name="Published">Events published and marked sent.</param>
/// <param name="Failed">True when a publish failed; the rest of the batch stays in the outbox.</param>
public readonly record struct OutboxRunResult(int Published, bool Failed);
