using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Operations.EventLog.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.EventLog;

/// <summary>
/// Turns <c>sar.subject-vault.sensitive-fields-changed.v1</c> into the log entry of FR-209 AC 2 (ADR-0021 rule 7, ADR-0022 rule 7): the field names and the
/// actor, never a value. The event id is recorded in the same transaction as the entry, so a redelivery creates no second entry. Only the fields of the
/// contract are read: a property outside it never reaches the <c>operations</c> database.
/// </summary>
internal sealed partial class SensitiveFieldsLogger(EventLogDbContext db, TimeProvider time, ILogger<SensitiveFieldsLogger> logger)
{
    public const string EventType = "sar.subject-vault.sensitive-fields-changed.v1";

    public async ValueTask HandleAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(envelope);
        if (!string.Equals(envelope.Type, EventType, StringComparison.Ordinal))
        {
            return;
        }

        SensitiveFieldsChangedData? data;
        try
        {
            data = JsonSerializer.Deserialize<SensitiveFieldsChangedData>(envelope.Data.GetRawText(), ContractJson.Options);
        }
        catch (JsonException)
        {
            data = null;
        }

        if (data is null || data.ChangedFields.Count == 0)
        {
            LogUnreadable(envelope.Id); // a payload that can never be read: dropping it is the only option
            return;
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        var inserted = await db.Database.ExecuteSqlInterpolatedAsync(
            $"INSERT INTO eventlog.processed_events (event_id, processed_at) VALUES ({envelope.Id}, {time.GetUtcNow()}) ON CONFLICT (event_id) DO NOTHING", cancellationToken).ConfigureAwait(false);
        if (inserted == 0)
        {
            return; // already logged
        }

        await EventLogService.AppendInTransactionAsync(
            db,
            new LogEntryDraft(
                data.IncidentId,
                data.Actor,
                LogEntryTypes.SubjectSensitiveFieldsChanged,
                [new LogRef { Kind = "subject", Id = data.SubjectId }],
                LogEntryDraft.DataOf(new { changedFields = data.ChangedFields, occurredAt = data.OccurredAt })),
            time,
            cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Event {EventId} of the subject vault has an unreadable payload and is dropped")]
    private partial void LogUnreadable(Guid eventId);
}

/// <summary>Reads <c>SUBJECT_VAULT</c> and appends the log entries. The consumer is durable, retries while the database is unavailable, and the service starts while NATS is down (NFR-803).</summary>
internal sealed class SensitiveFieldsConsumer(IServiceScopeFactory scopes, IEventBus bus) : BackgroundService
{
    public const string DurableName = "operations-eventlog-subject-vault";

    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        bus.ConsumeAsync(
            new EventConsumerOptions(StreamDefinition.SubjectVault.Name, DurableName, ["sar.subject-vault.sensitive-fields-changed.*"])
            {
                MaxDeliver = 500,
                RetryDelay = TimeSpan.FromSeconds(3),
                InactiveThreshold = TimeSpan.FromDays(7),
            },
            async (envelope, cancellationToken) =>
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<SensitiveFieldsLogger>().HandleAsync(envelope, cancellationToken).ConfigureAwait(false);
            },
            stoppingToken);
}
