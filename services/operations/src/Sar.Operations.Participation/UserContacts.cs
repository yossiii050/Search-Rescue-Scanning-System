using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Operations.Participation.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Participation;

/// <summary>A user's contact details as <c>identity</c> published them (table <c>participation.user_contacts</c>, ICD-005 section 2.4).</summary>
internal sealed class UserContactRecord
{
    public Guid UserId { get; set; }

    public long Version { get; set; }

    public string Phone { get; set; } = string.Empty;
}

/// <summary>
/// Keeps the phone number of each user (FR-212 AC 3, FR-511 AC 2, FR-1004). The newest version wins, so a replayed or older event changes
/// nothing. A phone number is Personal data: it is never written to a log (NFR-702).
/// </summary>
internal sealed partial class UserContactConsumer(IServiceScopeFactory scopes, IEventBus bus, ILogger<UserContactConsumer> logger) : BackgroundService
{
    public const string Durable = "operations-identity-contact";
    private const string ContactChanged = "sar.identity-contact.user-contact-changed.v1";

    [LoggerMessage(Level = LogLevel.Warning, Message = "The contact consumer stopped; retrying")]
    private static partial void Stopped(ILogger logger, Exception exception);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var options = new EventConsumerOptions(StreamDefinition.IdentityContact.Name, Durable, [StreamDefinition.IdentityContact.Subjects]) { MaxDeliver = 100 };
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
        if (envelope.Type != ContactChanged)
        {
            return;
        }

        UserContact contact;
        try
        {
            contact = JsonSerializer.Deserialize<UserContact>(envelope.Data.GetRawText(), ContractJson.Options) ?? throw new JsonException("contact without data");
        }
        catch (JsonException)
        {
            return; // An event outside the contract can never be applied: do not redeliver it.
        }

        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<ParticipationDbContext>();
        await db.Database.ExecuteSqlAsync(
            $"""
            INSERT INTO participation.user_contacts AS c (user_id, version, phone)
            VALUES ({contact.UserId}, {contact.Version}, {contact.Phone})
            ON CONFLICT (user_id) DO UPDATE SET version = EXCLUDED.version, phone = EXCLUDED.phone
            WHERE c.version < EXCLUDED.version
            """,
            cancellationToken).ConfigureAwait(false);
    }
}

/// <summary>Phone numbers of participations, through their user; a simulated participation has none (ICD-004 section 1.11).</summary>
internal sealed class ParticipationContacts(ParticipationDbContext db) : IParticipationContacts
{
    public Task<bool> HasPhoneAsync(Guid participationId, CancellationToken cancellationToken) =>
        db.Participations.AsNoTracking()
            .Where(p => p.Id == participationId && !p.IsSimulated && p.UserId != null)
            .AnyAsync(p => db.UserContacts.Any(c => c.UserId == p.UserId), cancellationToken);

    public async Task<IReadOnlyDictionary<Guid, string>> PhonesAsync(IReadOnlyCollection<Guid> participationIds, CancellationToken cancellationToken)
    {
        var ids = participationIds.ToArray();
        return await db.Participations.AsNoTracking()
            .Where(p => ids.Contains(p.Id) && !p.IsSimulated && p.UserId != null)
            .Join(db.UserContacts.AsNoTracking(), p => p.UserId, c => (Guid?)c.UserId, (p, c) => new { p.Id, c.Phone })
            .ToDictionaryAsync(x => x.Id, x => x.Phone, cancellationToken).ConfigureAwait(false);
    }

    public async Task<LeaderContact?> LeaderAsync(Guid leaderParticipationId, Guid teamId, CancellationToken cancellationToken)
    {
        var name = await db.Participations.AsNoTracking()
            .Where(p => p.Id == leaderParticipationId && p.TeamId == teamId && p.EndedAt == null)
            .Select(p => p.DisplayName)
            .SingleOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (name is null)
        {
            return null;
        }

        var phones = await PhonesAsync([leaderParticipationId], cancellationToken).ConfigureAwait(false);
        return new LeaderContact(name, phones.GetValueOrDefault(leaderParticipationId));
    }
}
