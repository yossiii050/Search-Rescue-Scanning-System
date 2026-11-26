using System.Text.Json;
using Microsoft.Extensions.Logging;
using Sar.Messaging;

namespace Sar.Authorization.Identity;

/// <summary>
/// Applies <c>sar.identity.*</c> events to the identity read model (ICD-005 sections 2 and 3). Every user event carries the full
/// current state, so every user event type is handled the same way; the highest version wins, which makes handling idempotent and
/// order independent. Catalog events change no authorization state and are ignored here.
/// </summary>
public sealed partial class IdentityEventApplier(IIdentityStore store, ILogger<IdentityEventApplier> logger)
{
    public const string Stream = "IDENTITY";
    public const string SubjectFilter = "sar.identity.>";
    private const string UserTypePrefix = "sar.identity.user-";

    public async ValueTask HandleAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(envelope);
        if (!envelope.Type.StartsWith(UserTypePrefix, StringComparison.Ordinal))
        {
            return;
        }

        var state = Parse(envelope.Data);
        var applied = await store.ApplyAsync(state, cancellationToken).ConfigureAwait(false);
        if (!applied)
        {
            NotNewer(logger, envelope.Id, state.UserId);
        }
    }

    [LoggerMessage(EventId = 5101, Level = LogLevel.Debug, Message = "Identity event {EventId} for user {UserId} is not newer than the stored version")]
    private static partial void NotNewer(ILogger logger, Guid eventId, Guid userId);

    internal static UserAuthState Parse(JsonElement data)
    {
        // A malformed event throws: the bus redelivers and finally gives up, it never changes the read model.
        var userId = data.GetProperty("userId").GetGuid();
        var version = data.GetProperty("version").GetInt64();
        if (version < 1)
        {
            throw new JsonException("The identity event has no valid version.");
        }

        var status = data.GetProperty("status").GetString();
        if (status is not (UserStatus.Active or UserStatus.Blocked))
        {
            throw new JsonException("The identity event has an unknown status.");
        }

        return new UserAuthState(
            userId,
            version,
            status,
            Strings(data.GetProperty("globalRoles")),
            Strings(data.GetProperty("qualificationCodes")),
            data.GetProperty("displayName").GetString() ?? string.Empty);
    }

    private static string[] Strings(JsonElement array) =>
        array.EnumerateArray().Select(e => e.GetString() ?? throw new JsonException("array item")).ToArray();
}

/// <summary>Consumes the <c>IDENTITY</c> stream from its beginning with a durable consumer per service (ICD-005 section 3 rule 1).</summary>
public sealed partial class IdentityConsumerService(
    IEventBus bus,
    IdentityEventApplier handler,
    IdentityConsumerOptions options,
    ILogger<IdentityConsumerService> logger) : Microsoft.Extensions.Hosting.BackgroundService
{
    [LoggerMessage(EventId = 5102, Level = LogLevel.Warning, Message = "The identity consumer stopped; retrying")]
    private static partial void ConsumerStopped(ILogger logger, Exception exception);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var consumer = new EventConsumerOptions(IdentityEventApplier.Stream, options.Durable, [IdentityEventApplier.SubjectFilter]);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await bus.ConsumeAsync(consumer, handler.HandleAsync, stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception)
            {
                ConsumerStopped(logger, exception);
                await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken).ConfigureAwait(false);
            }
        }
    }
}

/// <summary>The durable consumer name of the service, unique per service (for example <c>operations-identity</c>).</summary>
public sealed record IdentityConsumerOptions(string Durable);
