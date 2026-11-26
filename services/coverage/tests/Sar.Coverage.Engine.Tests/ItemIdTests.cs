namespace Sar.Coverage.Engine.Tests;

public class ItemIdTests
{
    [Fact]
    public void Uuid_v5_matches_the_published_test_vector()
    {
        // RFC 9562 / widely used vector: uuid5(NAMESPACE_DNS, "www.example.com").
        var dns = new Guid("6ba7b810-9dad-11d1-80b4-00c04fd430c8");
        Assert.Equal(new Guid("2ed6657d-e927-568b-95e1-2665a8aea6a2"), ItemIds.V5(dns, "www.example.com"));
    }

    [Fact]
    public void The_same_participation_bucket_and_quality_always_give_the_same_id()
    {
        var bucket = CoverageItems.BucketStart(TestData.T0.AddSeconds(42), TestData.BucketSeconds);
        var a = ItemIds.ForItem(TestData.Participation, bucket, CoverageQuality.Normal);
        var b = ItemIds.ForItem(TestData.Participation, bucket, CoverageQuality.Normal);
        Assert.Equal(a, b);
    }

    [Fact]
    public void Another_bucket_quality_or_participation_gives_another_id()
    {
        var bucket = CoverageItems.BucketStart(TestData.T0, TestData.BucketSeconds);
        var baseId = ItemIds.ForItem(TestData.Participation, bucket, CoverageQuality.Normal);
        Assert.NotEqual(baseId, ItemIds.ForItem(TestData.Participation, bucket.AddSeconds(300), CoverageQuality.Normal));
        Assert.NotEqual(baseId, ItemIds.ForItem(TestData.Participation, bucket, CoverageQuality.LowAccuracy));
        Assert.NotEqual(baseId, ItemIds.ForItem(Guid.NewGuid(), bucket, CoverageQuality.Normal));
    }

    [Fact]
    public void A_bucket_start_is_aligned_to_the_bucket_length_and_contains_the_time()
    {
        var time = TestData.T0.AddSeconds(299.9);
        var start = CoverageItems.BucketStart(time, 300);
        Assert.Equal(0, start.ToUnixTimeSeconds() % 300);
        Assert.True(start <= time && time < start.AddSeconds(300));
        Assert.Equal(start.AddSeconds(300), CoverageItems.BucketStart(start.AddSeconds(300), 300));
    }
}
