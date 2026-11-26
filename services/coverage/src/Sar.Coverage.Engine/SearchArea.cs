using NetTopologySuite.Geometries;

namespace Sar.Coverage.Engine;

/// <summary>
/// The incident's search area in the local plane. Percentages use the exact area as the denominator and the
/// polygon as the clipping shape (ADR-0018 rule 11): a circle has area pi * r^2 and a 256-vertex polygon.
/// </summary>
public sealed class SearchArea
{
    /// <summary>Quadrant segments of the clipping polygon of a circle: 4 * 64 = 256 vertices.</summary>
    public const int CircleQuadrantSegments = 64;

    private static readonly GeometryFactory Factory = new();

    public SearchArea(Geometry polygon, double exactAreaM2)
    {
        ArgumentNullException.ThrowIfNull(polygon);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(exactAreaM2);
        Polygon = polygon;
        ExactAreaM2 = exactAreaM2;
    }

    /// <summary>The shape used for clipping.</summary>
    public Geometry Polygon { get; }

    /// <summary>The exact area (the denominator of the percentages).</summary>
    public double ExactAreaM2 { get; }

    /// <summary>A circle around a WGS 84 center (FR-207: the MVP search area).</summary>
    public static SearchArea Circle(IProjection projection, double centerLatitude, double centerLongitude, double radiusM)
    {
        ArgumentNullException.ThrowIfNull(projection);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(radiusM);
        var (x, y) = projection.Forward(centerLatitude, centerLongitude);
        return Circle(x, y, radiusM);
    }

    /// <summary>A circle around a point of the local plane.</summary>
    public static SearchArea Circle(double centerX, double centerY, double radiusM)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(radiusM);
        var polygon = Factory.CreatePoint(new Coordinate(centerX, centerY)).Buffer(radiusM, CircleQuadrantSegments);
        return new SearchArea(polygon, Math.PI * radiusM * radiusM);
    }
}
