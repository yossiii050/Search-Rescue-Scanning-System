namespace Sar.Coverage.Engine.Tests;

public class ProjectionTests
{
    [Fact]
    public void Origin_maps_to_zero_and_back()
    {
        var p = TestData.Projection;
        var (x, y) = p.Forward(TestData.OriginLat, TestData.OriginLon);
        Assert.Equal(0, x, 6);
        Assert.Equal(0, y, 6);
        var (lat, lon) = p.Inverse(0, 0);
        Assert.Equal(TestData.OriginLat, lat, 9);
        Assert.Equal(TestData.OriginLon, lon, 9);
    }

    [Theory]
    [InlineData(0, 0)]
    [InlineData(1500, -2300)]
    [InlineData(-4000, 4000)]
    [InlineData(9000, 1)]
    public void Forward_then_inverse_returns_the_same_place(double east, double north)
    {
        var (lat, lon) = TestData.At(east, north);
        var (x, y) = TestData.Projection.Forward(lat, lon);
        var (lat2, lon2) = TestData.Projection.Inverse(x, y);
        Assert.Equal(lat, lat2, 9);
        Assert.Equal(lon, lon2, 9);
    }

    [Theory]
    [InlineData(1000, 0)]
    [InlineData(0, 1000)]
    [InlineData(3000, 4000)]
    public void Distances_near_the_origin_are_metric_within_half_a_percent(double east, double north)
    {
        var (lat, lon) = TestData.At(east, north);
        var (x, y) = TestData.Projection.Forward(lat, lon);
        var expected = Math.Sqrt((east * east) + (north * north));
        Assert.InRange(Math.Sqrt((x * x) + (y * y)) / expected, 0.995, 1.005);
    }

    [Fact]
    public void An_origin_outside_the_valid_range_is_rejected()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => new AeqdProjection(91, 0));
        Assert.Throws<ArgumentOutOfRangeException>(() => new AeqdProjection(0, 181));
    }
}
