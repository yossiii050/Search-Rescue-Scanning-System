using Microsoft.EntityFrameworkCore;

namespace Sar.Telemetry.Infrastructure;

/// <summary>
/// The per-incident sequence of the ICD-002 <c>telemetry</c> stream: assigned to every event that maps to a C2 live message
/// (<c>reports-accepted</c>, <c>comm-status-changed</c>, <c>source-flagged</c>) in the same transaction as the change. The row lock held until
/// commit serializes writers of one incident, so the sequence is contiguous and in commit order.
/// </summary>
internal static class TelemetrySequence
{
    public static async Task<long> NextAsync(DbContext context, Guid incidentId, CancellationToken cancellationToken)
    {
        if (context.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("The stream sequence must be taken inside the transaction of the change.");
        }

        var rows = await context.Database
            .SqlQuery<long>($"""
                INSERT INTO telemetry_seq (incident_id, last_seq) VALUES ({incidentId}, 1)
                ON CONFLICT (incident_id) DO UPDATE SET last_seq = telemetry_seq.last_seq + 1
                RETURNING last_seq AS "Value"
                """)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return rows.Single();
    }
}
