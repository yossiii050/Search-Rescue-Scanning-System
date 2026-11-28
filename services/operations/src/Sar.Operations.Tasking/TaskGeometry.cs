using System.Text.Json;
using NetTopologySuite.Geometries;

namespace Sar.Operations.Tasking;

/// <summary>Validation of a task geometry (FR-401 AC 1 and 3, FR-402 AC 2, ICD-004 section 1.16). Pure.</summary>
internal static class TaskGeometry
{
    public const string SelfIntersection = "self-intersection";
    public const string ZeroArea = "zero-area";
    public const string WrongType = "wrong-type";

    private static readonly GeometryFactory Factory = new();

    /// <summary>
    /// Returns the rejection detail code, or <see langword="null"/> when the geometry is acceptable for the task type. <c>area-scan</c> needs a
    /// Polygon with no self-intersection and a non-zero area; LineString and Point are accepted for other types (FR-402 AC 2); a Multi* geometry never.
    /// </summary>
    public static string? Validate(JsonElement? geometry, bool requiresPolygon, out List<(double Lon, double Lat)> vertices)
    {
        vertices = [];
        if (geometry is not { ValueKind: JsonValueKind.Object } g)
        {
            return requiresPolygon ? WrongType : null; // OQ-038: an area-scan task needs its area
        }

        try
        {
            var type = g.TryGetProperty("type", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() : null;
            if (!g.TryGetProperty("coordinates", out var coordinates) || type is not ("Polygon" or "LineString" or "Point") || (requiresPolygon && type != "Polygon"))
            {
                return WrongType;
            }

            switch (type)
            {
                case "Point":
                    vertices.Add(Position(coordinates));
                    return null;
                case "LineString":
                    vertices.AddRange(coordinates.EnumerateArray().Select(Position));
                    return vertices.Count >= 2 ? null : WrongType;
                default:
                    return ValidatePolygon(coordinates, vertices);
            }
        }
        catch (Exception error) when (error is InvalidOperationException or KeyNotFoundException or FormatException or IndexOutOfRangeException)
        {
            return WrongType;
        }
    }

    private static string? ValidatePolygon(JsonElement coordinates, List<(double Lon, double Lat)> vertices)
    {
        var rings = coordinates.EnumerateArray().Select(ring => ring.EnumerateArray().Select(Position).ToList()).ToList();
        if (rings.Count == 0 || rings.Any(r => r.Count < 4 || r[0] != r[^1]))
        {
            return ZeroArea; // fewer than 4 positions or not closed: no area (ICD-004 section 1.16)
        }

        var shell = Factory.CreateLinearRing([.. rings[0].Select(p => new Coordinate(p.Lon, p.Lat))]);
        var holes = rings.Skip(1).Select(r => Factory.CreateLinearRing([.. r.Select(p => new Coordinate(p.Lon, p.Lat))])).ToArray();
        var polygon = Factory.CreatePolygon(shell, holes);
        // A figure eight has a signed area that cancels out, so the extent of the points decides: no extent is no area, otherwise a crossing ring.
        if (polygon.ConvexHull().Area < 1e-12)
        {
            return ZeroArea;
        }

        if (!polygon.IsValid)
        {
            return SelfIntersection;
        }

        if (polygon.Area < 1e-12)
        {
            return ZeroArea;
        }

        vertices.AddRange(rings[0]);
        return null;
    }

    private static (double Lon, double Lat) Position(JsonElement position)
    {
        var lon = position[0].GetDouble();
        var lat = position[1].GetDouble();
        if (lon is < -180 or > 180 || lat is < -90 or > 90)
        {
            throw new FormatException("A position is outside WGS 84.");
        }

        return (lon, lat);
    }

    /// <summary>True when a vertex lies outside the circular search area (FR-401 AC 3). A circle is convex, so every vertex inside means the shape is inside.</summary>
    public static bool ExtendsBeyond(IEnumerable<(double Lon, double Lat)> vertices, double centerLat, double centerLon, double radiusM) =>
        vertices.Any(v => DistanceM(centerLat, centerLon, v.Lat, v.Lon) > radiusM);

    private static double DistanceM(double lat1, double lon1, double lat2, double lon2)
    {
        const double earthRadiusM = 6_371_008.8;
        var dLat = (lat2 - lat1) * Math.PI / 180;
        var dLon = (lon2 - lon1) * Math.PI / 180;
        var a = (Math.Sin(dLat / 2) * Math.Sin(dLat / 2))
            + (Math.Cos(lat1 * Math.PI / 180) * Math.Cos(lat2 * Math.PI / 180) * Math.Sin(dLon / 2) * Math.Sin(dLon / 2));
        return 2 * earthRadiusM * Math.Asin(Math.Min(1, Math.Sqrt(a)));
    }
}
