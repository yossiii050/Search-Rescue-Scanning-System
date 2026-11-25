using System.Text.Json;

namespace Sar.Operations.Incident;

/// <summary>The rendering geometry of a circular search area (ICD-002 section 5.5: a Polygon with 64 vertices).</summary>
internal static class SearchArea
{
    public const int Vertices = 64;
    private const double EarthRadiusM = 6_371_008.8;

    /// <summary>GeoJSON Polygon, WGS 84 <c>[lon, lat]</c>, closed ring, 6 decimal places. Coverage percentages use the exact circle, not this polygon.</summary>
    public static JsonElement Circle(double lat, double lon, double radiusM)
    {
        var phi1 = ToRadians(lat);
        var lambda1 = ToRadians(lon);
        var angular = radiusM / EarthRadiusM;
        var ring = new double[Vertices + 1][];
        for (var k = 0; k < Vertices; k++)
        {
            var theta = 2 * Math.PI * k / Vertices;
            var phi2 = Math.Asin((Math.Sin(phi1) * Math.Cos(angular)) + (Math.Cos(phi1) * Math.Sin(angular) * Math.Cos(theta)));
            var lambda2 = lambda1 + Math.Atan2(Math.Sin(theta) * Math.Sin(angular) * Math.Cos(phi1), Math.Cos(angular) - (Math.Sin(phi1) * Math.Sin(phi2)));
            ring[k] = [Math.Round(ToDegrees(lambda2), 6), Math.Round(ToDegrees(phi2), 6)];
        }

        ring[Vertices] = ring[0];
        return JsonSerializer.SerializeToElement(new { type = "Polygon", coordinates = new[] { ring } });
    }

    private static double ToRadians(double degrees) => degrees * Math.PI / 180;

    private static double ToDegrees(double radians) => radians * 180 / Math.PI;
}
