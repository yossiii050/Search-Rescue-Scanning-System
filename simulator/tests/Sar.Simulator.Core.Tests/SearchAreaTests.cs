namespace Sar.Simulator.Core.Tests;

public sealed class SearchAreaTests
{
    [Theory]
    [InlineData(-90.1, 34.9)]
    [InlineData(90.1, 34.9)]
    [InlineData(31.0, -180.1)]
    [InlineData(31.0, 180.1)]
    [InlineData(double.NaN, 34.9)]
    [InlineData(31.0, double.PositiveInfinity)]
    public void GeoPoint_rejects_out_of_range_or_non_finite_coordinates(double lat, double lon)
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => new GeoPoint(lat, lon));
    }

    [Fact]
    public void CircularSearchArea_contains_interior_and_rejects_outside_points()
    {
        var center = new GeoPoint(31.0107, 34.9506);
        var area = new CircularSearchArea(center, 500.0);

        Assert.True(area.Contains(center));
        Assert.True(area.Contains(new GeoPoint(31.0120, 34.9510)));
        Assert.False(area.Contains(new GeoPoint(31.0200, 34.9506)));
    }

    [Theory]
    [InlineData(0.0)]
    [InlineData(-10.0)]
    [InlineData(double.NaN)]
    [InlineData(double.PositiveInfinity)]
    public void CircularSearchArea_rejects_non_positive_or_non_finite_radius(double radius)
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => new CircularSearchArea(new GeoPoint(31.0, 34.9), radius));
    }

    [Fact]
    public void BoundingBoxSearchArea_contains_boundary_and_sampled_points()
    {
        var area = new BoundingBoxSearchArea(31.00, 31.02, 34.94, 34.96);
        var random = new SeededRandomSource(123);

        Assert.True(area.Contains(new GeoPoint(31.00, 34.94)));
        Assert.True(area.Contains(new GeoPoint(31.02, 34.96)));
        Assert.False(area.Contains(new GeoPoint(30.999, 34.95)));
        Assert.False(area.Contains(new GeoPoint(31.01, 34.961)));

        for (var i = 0; i < 200; i++)
        {
            Assert.True(area.Contains(area.SamplePoint(random)));
        }
    }

    [Fact]
    public void BoundingBoxSearchArea_rejects_inverted_bounds()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => new BoundingBoxSearchArea(31.02, 31.00, 34.94, 34.96));
        Assert.Throws<ArgumentOutOfRangeException>(() => new BoundingBoxSearchArea(31.00, 31.02, 34.96, 34.94));
    }

    [Fact]
    public void PolygonSearchArea_supports_concave_L_shape_and_closed_geojson_rings()
    {
        // Concave L-shaped polygon whose bounding-box center (31.0075, 34.9575) lies outside the L.
        var closedRing = new[]
        {
            new GeoPoint(31.000, 34.950),
            new GeoPoint(31.010, 34.950),
            new GeoPoint(31.010, 34.953),
            new GeoPoint(31.003, 34.953),
            new GeoPoint(31.003, 34.960),
            new GeoPoint(31.000, 34.960),
            new GeoPoint(31.000, 34.950),
        };
        var area = new PolygonSearchArea(closedRing);
        var random = new SeededRandomSource(42);

        Assert.Equal(6, area.Vertices.Count);
        Assert.True(area.Contains(area.InteriorPoint));
        Assert.True(area.Contains(new GeoPoint(31.001, 34.951)));
        Assert.False(area.Contains(new GeoPoint(31.008, 34.958)));

        for (var i = 0; i < 200; i++)
        {
            Assert.True(area.Contains(area.SamplePoint(random)));
        }
    }

    [Fact]
    public void PolygonSearchArea_rejects_degenerate_polygons()
    {
        Assert.Throws<ArgumentException>(() => new PolygonSearchArea(
        [
            new GeoPoint(31.0, 34.9),
            new GeoPoint(31.1, 34.9),
        ]));

        // Collinear vertices enclose zero area.
        Assert.Throws<ArgumentException>(() => new PolygonSearchArea(
        [
            new GeoPoint(31.0, 34.9),
            new GeoPoint(31.1, 34.9),
            new GeoPoint(31.2, 34.9),
        ]));
    }
}
