using Microsoft.EntityFrameworkCore;

namespace Sar.Operations.Kernel;

/// <summary>
/// The per-incident sequence of the ICD-002 <c>operations</c> stream (ICD-004 section 3). It is shared by the modules of
/// <c>operations</c> (incident and participation events are one sequence) and lives in its own schema, <c>stream</c>.
/// </summary>
public static class OperationsSequence
{
    public const string Schema = "stream";

    /// <summary>
    /// Takes the next sequence number of the incident. Call it inside the same transaction as the state change and its outbox
    /// event: the row lock it takes is held until commit, so concurrent writers of one incident are serialized and the
    /// sequence is contiguous and in commit order.
    /// </summary>
    public static async Task<long> NextAsync(DbContext context, Guid incidentId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(context);
        if (context.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("The stream sequence must be taken inside the transaction of the state change.");
        }

        var rows = await context.Database
            .SqlQuery<long>($"""
                INSERT INTO stream.operations_seq (incident_id, last_seq) VALUES ({incidentId}, 1)
                ON CONFLICT (incident_id) DO UPDATE SET last_seq = stream.operations_seq.last_seq + 1
                RETURNING last_seq AS "Value"
                """)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return rows.Single();
    }

    /// <summary>The highest sequence committed for the incident (0 when it has none): the <c>asOfSeq</c> of a snapshot.</summary>
    public static async Task<long> CurrentAsync(DbContext context, Guid incidentId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(context);
        var rows = await context.Database
            .SqlQuery<long>($"""SELECT last_seq AS "Value" FROM stream.operations_seq WHERE incident_id = {incidentId}""")
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return rows.Count == 0 ? 0 : rows[0];
    }
}
