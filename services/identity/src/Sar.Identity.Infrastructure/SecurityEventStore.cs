using Microsoft.EntityFrameworkCore;
using Npgsql;
using Sar.Identity.Application;

namespace Sar.Identity.Infrastructure;

/// <summary>The <c>security_events</c> table (ADR-0019 rule 9): insert-only, deduplicated by the key of the source event.</summary>
internal sealed class SecurityEventStore(IdentityDbContext db) : ISecurityEventStore
{
    private const string PulledUntil = "security-events-pulled-until";

    public async Task<int> AddNewAsync(IReadOnlyList<SecurityEventRecord> records, CancellationToken cancellationToken)
    {
        var added = 0;
        foreach (var record in records)
        {
            // ON CONFLICT DO NOTHING: reading the same Keycloak event twice stores it once, and never updates a row (the table is append-only).
            added += await db.Database.ExecuteSqlAsync(
                $"""
                INSERT INTO security_events (event_id, time, kind, user_id, client_id, source_address, reason_code, external_id)
                VALUES ({record.EventId}, {record.Time}, {record.Kind}, {record.UserId}, {record.ClientId}, {record.SourceAddress}, {record.ReasonCode}, {record.ExternalId})
                ON CONFLICT (external_id) DO NOTHING
                """,
                cancellationToken).ConfigureAwait(false);
        }

        return added;
    }

    public async Task<DateTimeOffset?> GetPulledUntilAsync(CancellationToken cancellationToken) =>
        (await db.Checkpoints.AsNoTracking().SingleOrDefaultAsync(c => c.Name == PulledUntil, cancellationToken).ConfigureAwait(false))?.Value;

    public async Task SetPulledUntilAsync(DateTimeOffset value, CancellationToken cancellationToken)
    {
        var row = await db.Checkpoints.SingleOrDefaultAsync(c => c.Name == PulledUntil, cancellationToken).ConfigureAwait(false);
        if (row is null)
        {
            db.Checkpoints.Add(new CheckpointRow { Name = PulledUntil, Value = value });
        }
        else
        {
            row.Value = value;
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
    }
}
