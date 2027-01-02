using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Sar.Authorization.Identity;
using Sar.Messaging;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Participation;

/// <summary>
/// Ends the participation of a blocked user (FR-113 AC 4 and 5). The <c>IDENTITY</c> stream keeps only the latest event of a user, so
/// every user event with status <c>blocked</c> counts, and an unblock that arrives without its block still ends what predates it.
/// </summary>
internal sealed partial class UserBlockConsumer(IServiceScopeFactory scopes, IEventBus bus, ILogger<UserBlockConsumer> logger) : BackgroundService
{
    public const string Durable = "operations-identity-block";
    private const string UserTypePrefix = "sar.identity.user-";
    private const string Unblocked = "sar.identity.user-unblocked.v1";

    [LoggerMessage(Level = LogLevel.Warning, Message = "The block consumer stopped; retrying")]
    private static partial void Stopped(ILogger logger, Exception exception);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var options = new EventConsumerOptions(IdentityEventApplier.Stream, Durable, [IdentityEventApplier.SubjectFilter]) { MaxDeliver = 100 };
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
        ArgumentNullException.ThrowIfNull(envelope);
        if (!envelope.Type.StartsWith(UserTypePrefix, StringComparison.Ordinal)
            || envelope.Data.ValueKind != JsonValueKind.Object
            || !envelope.Data.TryGetProperty("userId", out var user) || !user.TryGetGuid(out var userId)
            || !envelope.Data.TryGetProperty("status", out var status))
        {
            return; // an event outside the contract can never be applied: do not redeliver it
        }

        var blocked = status.ValueEquals(UserStatus.Blocked);
        if (!blocked && envelope.Type != Unblocked)
        {
            return;
        }

        await using var scope = scopes.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<ParticipationService>()
            .EndBlockedAsync(userId, blocked ? null : envelope.Time, cancellationToken).ConfigureAwait(false);
    }
}
