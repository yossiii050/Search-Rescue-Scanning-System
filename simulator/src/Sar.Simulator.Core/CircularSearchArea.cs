namespace Sar.Simulator.Core;

/// <summary>
/// Circular geographic area defined by a WGS 84 center and a radius in meters (FR-207, ADR-0016).
/// </summary>
public sealed class CircularSearchArea : ISearchArea
{
    public CircularSearchArea(GeoPoint center, double radiusMeters)
    {
        if (!double.IsFinite(radiusMeters) || radiusMeters <= 0.0)
        {
            throw new ArgumentOutOfRangeException(nameof(radiusMeters), radiusMeters, "Radius must be finite and greater than zero.");
        }

        Center = center;
        RadiusMeters = radiusMeters;
    }

    public GeoPoint Center { get; }

    public double RadiusMeters { get; }

    public GeoPoint InteriorPoint => Center;

    public bool Contains(GeoPoint point) => GeoMath.DistanceMeters(Center, point) <= RadiusMeters;

    public GeoPoint SamplePoint(IRandomSource random)
    {
        ArgumentNullException.ThrowIfNull(random);

        // Uniform area distribution: r = R * sqrt(u), slightly inset to stay comfortably inside floating-point bounds.
        var distance = RadiusMeters * 0.99 * Math.Sqrt(random.NextDouble());
        var bearing = random.NextDouble(0.0, 360.0);
        var candidate = GeoMath.DestinationPoint(Center, bearing, distance);
        return Contains(candidate) ? candidate : Center;
    }
}
