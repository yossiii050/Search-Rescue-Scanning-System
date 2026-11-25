namespace Sar.Simulator.Core;

/// <summary>
/// Axis-aligned WGS 84 bounding box search area.
/// </summary>
public sealed class BoundingBoxSearchArea : ISearchArea
{
    public BoundingBoxSearchArea(double minLat, double maxLat, double minLon, double maxLon)
    {
        _ = new GeoPoint(minLat, minLon);
        _ = new GeoPoint(maxLat, maxLon);

        if (minLat >= maxLat)
        {
            throw new ArgumentOutOfRangeException(nameof(minLat), "minLat must be strictly less than maxLat.");
        }

        if (minLon >= maxLon)
        {
            throw new ArgumentOutOfRangeException(nameof(minLon), "minLon must be strictly less than maxLon.");
        }

        MinLat = minLat;
        MaxLat = maxLat;
        MinLon = minLon;
        MaxLon = maxLon;
        InteriorPoint = new GeoPoint((minLat + maxLat) * 0.5, (minLon + maxLon) * 0.5);
    }

    public double MinLat { get; }

    public double MaxLat { get; }

    public double MinLon { get; }

    public double MaxLon { get; }

    public GeoPoint InteriorPoint { get; }

    public bool Contains(GeoPoint point) =>
        point.Lat >= MinLat && point.Lat <= MaxLat &&
        point.Lon >= MinLon && point.Lon <= MaxLon;

    public GeoPoint SamplePoint(IRandomSource random)
    {
        ArgumentNullException.ThrowIfNull(random);

        var lat = random.NextDouble(MinLat, MaxLat);
        var lon = random.NextDouble(MinLon, MaxLon);
        return new GeoPoint(lat, lon);
    }
}
