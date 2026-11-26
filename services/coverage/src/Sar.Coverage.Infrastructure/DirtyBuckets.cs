using Microsoft.EntityFrameworkCore;

namespace Sar.Coverage.Infrastructure;

/// <summary>Writes dirty-bucket marks (ADR-0018 rule 8, 13). A re-mark keeps the bucket marked, bumps its generation, and keeps the oldest receive time.</summary>
internal static class DirtyBuckets
{
    public static async Task MarkAsync(
        CoverageDbContext db,
        Guid incidentId,
        Guid participationId,
        IEnumerable<DateTimeOffset> bucketStarts,
        DateTimeOffset now,
        DateTimeOffset receivedAt,
        CancellationToken cancellationToken)
    {
        foreach (var bucket in bucketStarts.Distinct())
        {
            // The generation lets the processing cycle clear exactly the marks it processed: a mark set while a cycle runs survives.
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"""
                INSERT INTO dirty_buckets (participation_id, bucket_start, incident_id, marked_at, generation, received_at)
                VALUES ({participationId}, {bucket}, {incidentId}, {now}, 1, {receivedAt})
                ON CONFLICT (participation_id, bucket_start) DO UPDATE
                SET marked_at = EXCLUDED.marked_at, generation = dirty_buckets.generation + 1, received_at = LEAST(dirty_buckets.received_at, EXCLUDED.received_at)
                """,
                cancellationToken).ConfigureAwait(false);
        }
    }
}
