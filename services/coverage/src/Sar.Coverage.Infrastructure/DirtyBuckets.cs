using Microsoft.EntityFrameworkCore;

namespace Sar.Coverage.Infrastructure;

/// <summary>Writes dirty-bucket marks (ADR-0018 rule 8, 13). Marking is idempotent: a bucket already marked stays marked.</summary>
internal static class DirtyBuckets
{
    public static async Task MarkAsync(
        CoverageDbContext db,
        Guid incidentId,
        Guid participationId,
        IEnumerable<DateTimeOffset> bucketStarts,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        foreach (var bucket in bucketStarts.Distinct())
        {
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"INSERT INTO dirty_buckets (participation_id, bucket_start, incident_id, marked_at) VALUES ({participationId}, {bucket}, {incidentId}, {now}) ON CONFLICT (participation_id, bucket_start) DO NOTHING",
                cancellationToken).ConfigureAwait(false);
        }
    }
}
