using System.Text.Json;
using NetTopologySuite.Geometries;

namespace Sar.Coverage.Infrastructure;

/// <summary>GeoJSON (RFC 7946) of area geometries for transport: Polygon or MultiPolygon, coordinates <c>[longitude, latitude]</c>.</summary>
internal static class GeoJson
{
    /// <summary>The geometry as a GeoJSON Polygon or MultiPolygon; <see langword="null"/> when it has no area.</summary>
    public static JsonElement? ToElement(Geometry geometry)
    {
        ArgumentNullException.ThrowIfNull(geometry);
        var polygons = new List<Polygon>();
        Collect(geometry, polygons);
        if (polygons.Count == 0)
        {
            return null;
        }

        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            if (polygons.Count == 1)
            {
                writer.WriteString("type", "Polygon");
                writer.WritePropertyName("coordinates");
                WritePolygon(writer, polygons[0]);
            }
            else
            {
                writer.WriteString("type", "MultiPolygon");
                writer.WritePropertyName("coordinates");
                writer.WriteStartArray();
                foreach (var polygon in polygons)
                {
                    WritePolygon(writer, polygon);
                }

                writer.WriteEndArray();
            }

            writer.WriteEndObject();
        }

        using var document = JsonDocument.Parse(stream.ToArray());
        return document.RootElement.Clone();
    }

    private static void Collect(Geometry geometry, List<Polygon> polygons)
    {
        switch (geometry)
        {
            case Polygon { IsEmpty: false } polygon:
                polygons.Add(polygon);
                break;
            case GeometryCollection collection:
                foreach (var part in collection.Geometries)
                {
                    Collect(part, polygons);
                }

                break;
        }
    }

    private static void WritePolygon(Utf8JsonWriter writer, Polygon polygon)
    {
        writer.WriteStartArray();
        WriteRing(writer, polygon.ExteriorRing);
        foreach (var hole in polygon.InteriorRings)
        {
            WriteRing(writer, hole);
        }

        writer.WriteEndArray();
    }

    private static void WriteRing(Utf8JsonWriter writer, LineString ring)
    {
        writer.WriteStartArray();
        foreach (var c in ring.Coordinates)
        {
            writer.WriteStartArray();
            writer.WriteNumberValue(c.X);
            writer.WriteNumberValue(c.Y);
            writer.WriteEndArray();
        }

        writer.WriteEndArray();
    }
}
