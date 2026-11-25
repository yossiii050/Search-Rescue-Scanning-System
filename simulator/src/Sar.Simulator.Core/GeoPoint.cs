namespace Sar.Simulator.Core;

/// <summary>
/// A WGS 84 geographic coordinate.
/// </summary>
public readonly record struct GeoPoint
{
    public GeoPoint(double lat, double lon)
    {
        if (!double.IsFinite(lat) || lat < -90.0 || lat > 90.0)
        {
            throw new ArgumentOutOfRangeException(nameof(lat), lat, "Latitude must be finite and within [-90, 90].");
        }

        if (!double.IsFinite(lon) || lon < -180.0 || lon > 180.0)
        {
            throw new ArgumentOutOfRangeException(nameof(lon), lon, "Longitude must be finite and within [-180, 180].");
        }

        Lat = lat;
        Lon = lon;
    }

    public double Lat { get; }

    public double Lon { get; }
}
