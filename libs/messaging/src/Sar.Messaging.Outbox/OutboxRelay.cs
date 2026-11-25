using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Sar.Messaging.Outbox;

/// <summary>
/// Publishes the outbox of one <typeparamref name="TContext"/> through <see cref="IEventBus"/> (ADR-0003 rule 2).
/// Events leave in ascending <see cref="OutboxMessage.Seq"/>; the first failure stops the batch, so order is kept
/// and a retry starts at the failed event. A relay holds a row lock on its batch, so several replicas never publish
/// the same event at the same time or out of order (replicas are serialized, not parallel). Delivery is at-least-once:
/// a crash between publish and "mark sent" publishes the event again. JetStream drops the duplicate by its id only
/// within the stream's duplicate window (2 minutes), so consumers must be idempotent (<see cref="IdempotentHandler"/>).
/// Order is by <see cref="OutboxMessage.Seq"/>, which is insert order: events of one aggregate written by concurrent
/// transactions could be committed in a different order; aggregate concurrency control (ADR-0015) prevents that.
/// A row that can never be published (undeserializable payload, no stream for its subject) blocks the rows behind it
/// and is retried with backoff forever; <c>attempts</c> and <c>last_error</c> show it. Parking such rows is an open point.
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
                // Progress (some events published) resets the backoff even when a later event of the batch failed.
                backoff = result.Failed && result.Published == 0 ? NextBackoff(backoff) : (result.Failed ? _options.InitialBackoff : TimeSpan.Zero);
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
                try
                {
                    await Task.Delay(backoff, time, stoppingToken).ConfigureAwait(false);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    return;
                }
            }
        }
    }

    /// <summary>Publishes one batch. Public so tests and tools can drive the relay deterministically.</summary>
    public async Task<OutboxRunResult> RunOnceAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<TContext>();
        await using var transaction = await context.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);

        // Schema-qualified: a service with several DbContexts (one per module) keeps one outbox per schema.
        var table = context.Model.FindEntityType(typeof(OutboxMessage))!.GetSchemaQualifiedTableName()!;
#pragma warning disable EF1002 // the table name comes from the EF model (a constant of the service), never from user input
        var batch = await context.Set<OutboxMessage>()
            .FromSqlRaw($"SELECT * FROM \"{table.Replace(".", "\".\"", StringComparison.Ordinal)}\" WHERE sent_at IS NULL ORDER BY seq LIMIT {{0}} FOR UPDATE", _options.BatchSize)
            .OrderBy(m => m.Seq)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
#pragma warning restore EF1002

        var published = 0;
        var failed = false;
        foreach (var message in batch)
        {
            try
            {
                var envelope = JsonSerializer.Deserialize<EventEnvelope>(message.Payload, EventEnvelope.Json)
                    ?? throw new JsonException("Empty outbox payload.");
                using var publishTimeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                publishTimeout.CancelAfter(_options.PublishTimeout);
                await bus.PublishAsync(envelope, publishTimeout.Token).ConfigureAwait(false);
                message.SentAt = time.GetUtcNow();
                message.LastError = null;
                published++;
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception error)
            {
                message.Attempts++;
                message.LastError = error.Message.Length > 500 ? error.Message[..500] : error.Message;
                LogPublishFailed(error, message.Id, message.Attempts);
                failed = true;
                break;
            }
        }

        // What was published is marked even when the run is cancelled or a later event failed.
        await context.SaveChangesAsync(CancellationToken.None).ConfigureAwait(false);
        await transaction.CommitAsync(CancellationToken.None).ConfigureAwait(false);
        cancellationToken.ThrowIfCancellationRequested();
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
