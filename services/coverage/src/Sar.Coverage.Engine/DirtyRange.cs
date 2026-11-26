namespace Sar.Coverage.Engine;

/// <summary>Dirty-bucket computation (ADR-0018 rule 8): which buckets must be recomputed after a change.</summary>
public static class DirtyRange
{
    /// <summary>
    /// A new point at <paramref name="newPointTime"/> marks dirty every bucket from the second kept point before
    /// it to the second kept point after it (its status and that of its neighbors may change, rules 3 and 4).
    /// <paramref name="analysisAfterInsert"/> is the analysis that already contains the new point. When fewer than
    /// two kept points exist on a side, the range extends to the outermost one.
    /// </summary>
    public static IReadOnlyList<DateTimeOffset> ForNewPoint(
        TrackAnalysis analysisAfterInsert,
        DateTimeOffset newPointTime,
        int bucketSeconds)
    {
        ArgumentNullException.ThrowIfNull(analysisAfterInsert);

        var kept = analysisAfterInsert.Points.Where(p => p.IsKept).ToArray();
        var before = kept.Where(p => p.DeviceTime < newPointTime).ToArray();
        var after = kept.Where(p => p.DeviceTime > newPointTime).ToArray();

        var start = newPointTime;
        if (before.Length > 0)
        {
            start = before[Math.Max(0, before.Length - 2)].DeviceTime;
        }

        var end = newPointTime;
        if (after.Length > 0)
        {
            end = after[Math.Min(1, after.Length - 1)].DeviceTime;
        }

        return Buckets(start, end, bucketSeconds);
    }

    /// <summary>A change of collection windows marks dirty every bucket that overlaps the changed period.</summary>
    public static IReadOnlyList<DateTimeOffset> ForWindowChange(
        DateTimeOffset changedFrom,
        DateTimeOffset changedTo,
        int bucketSeconds)
    {
        if (changedTo < changedFrom)
        {
            throw new ArgumentException("The changed period ends before it starts.", nameof(changedTo));
        }

        return Buckets(changedFrom, changedTo, bucketSeconds);
    }

    private static List<DateTimeOffset> Buckets(DateTimeOffset from, DateTimeOffset to, int bucketSeconds)
    {
        var result = new List<DateTimeOffset>();
        var last = CoverageItems.BucketStart(to, bucketSeconds);
        for (var bucket = CoverageItems.BucketStart(from, bucketSeconds); bucket <= last; bucket = bucket.AddSeconds(bucketSeconds))
        {
            result.Add(bucket);
        }

        return result;
    }
}
