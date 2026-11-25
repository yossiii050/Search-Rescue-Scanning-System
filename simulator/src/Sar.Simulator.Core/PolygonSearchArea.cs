namespace Sar.Simulator.Core;

/// <summary>
/// Simple polygon search area defined by an ordered ring of WGS 84 vertices.
/// Accepts either an open ring or a closed GeoJSON ring (last vertex equal to first).
/// </summary>
public sealed class PolygonSearchArea : ISearchArea
{
    private const double BoundaryEpsilon = 1e-11;

    private readonly GeoPoint[] _ring;
    private readonly double _minLat;
    private readonly double _maxLat;
    private readonly double _minLon;
    private readonly double _maxLon;

    public PolygonSearchArea(IReadOnlyList<GeoPoint> vertices)
    {
        ArgumentNullException.ThrowIfNull(vertices);

        var count = vertices.Count;
        if (count >= 4 && vertices[^1] == vertices[0])
        {
            count--;
        }

        if (count < 3)
        {
            throw new ArgumentException("A polygon requires at least 3 distinct vertices.", nameof(vertices));
        }

        _ring = new GeoPoint[count];
        _minLat = double.PositiveInfinity;
        _maxLat = double.NegativeInfinity;
        _minLon = double.PositiveInfinity;
        _maxLon = double.NegativeInfinity;

        for (var i = 0; i < count; i++)
        {
            var vertex = vertices[i];
            _ring[i] = vertex;
            _minLat = Math.Min(_minLat, vertex.Lat);
            _maxLat = Math.Max(_maxLat, vertex.Lat);
            _minLon = Math.Min(_minLon, vertex.Lon);
            _maxLon = Math.Max(_maxLon, vertex.Lon);
        }

        if (Math.Abs(ComputeSignedArea(_ring)) < 1e-15)
        {
            throw new ArgumentException("Polygon vertices must enclose a non-zero area.", nameof(vertices));
        }

        InteriorPoint = FindInteriorPoint();
    }

    public IReadOnlyList<GeoPoint> Vertices => _ring;

    public GeoPoint InteriorPoint { get; }

    public bool Contains(GeoPoint point)
    {
        if (point.Lat < _minLat - BoundaryEpsilon || point.Lat > _maxLat + BoundaryEpsilon ||
            point.Lon < _minLon - BoundaryEpsilon || point.Lon > _maxLon + BoundaryEpsilon)
        {
            return false;
        }

        var inside = false;
        for (int i = 0, j = _ring.Length - 1; i < _ring.Length; j = i++)
        {
            var a = _ring[j];
            var b = _ring[i];

            if (IsPointOnSegment(point, a, b))
            {
                return true;
            }

            var intersects = ((a.Lat > point.Lat) != (b.Lat > point.Lat)) &&
                             (point.Lon < (((b.Lon - a.Lon) * (point.Lat - a.Lat)) / (b.Lat - a.Lat)) + a.Lon);
            if (intersects)
            {
                inside = !inside;
            }
        }

        return inside;
    }

    public GeoPoint SamplePoint(IRandomSource random)
    {
        ArgumentNullException.ThrowIfNull(random);

        for (var attempt = 0; attempt < 1024; attempt++)
        {
            var lat = random.NextDouble(_minLat, _maxLat);
            var lon = random.NextDouble(_minLon, _maxLon);
            var candidate = new GeoPoint(lat, lon);
            if (Contains(candidate))
            {
                return candidate;
            }
        }

        return InteriorPoint;
    }

    private GeoPoint FindInteriorPoint()
    {
        // Try the geometric centroid first (always inside for convex polygons).
        var centroid = ComputeCentroid(_ring);
        if (Contains(centroid))
        {
            return centroid;
        }

        // For concave polygons, scan a deterministic grid inside the bounding box.
        const int gridSteps = 32;
        for (var row = 1; row < gridSteps; row++)
        {
            var lat = _minLat + ((_maxLat - _minLat) * row / gridSteps);
            for (var col = 1; col < gridSteps; col++)
            {
                var lon = _minLon + ((_maxLon - _minLon) * col / gridSteps);
                var candidate = new GeoPoint(lat, lon);
                if (Contains(candidate))
                {
                    return candidate;
                }
            }
        }

        return _ring[0];
    }

    private static double ComputeSignedArea(GeoPoint[] ring)
    {
        var area = 0.0;
        for (int i = 0, j = ring.Length - 1; i < ring.Length; j = i++)
        {
            area += (ring[j].Lon * ring[i].Lat) - (ring[i].Lon * ring[j].Lat);
        }

        return area * 0.5;
    }

    private static GeoPoint ComputeCentroid(GeoPoint[] ring)
    {
        var signedArea = ComputeSignedArea(ring);
        var cx = 0.0;
        var cy = 0.0;

        for (int i = 0, j = ring.Length - 1; i < ring.Length; j = i++)
        {
            var cross = (ring[j].Lon * ring[i].Lat) - (ring[i].Lon * ring[j].Lat);
            cx += (ring[j].Lon + ring[i].Lon) * cross;
            cy += (ring[j].Lat + ring[i].Lat) * cross;
        }

        var factor = 1.0 / (6.0 * signedArea);
        return new GeoPoint(
            Math.Clamp(cy * factor, -90.0, 90.0),
            Math.Clamp(cx * factor, -180.0, 180.0));
    }

    private static bool IsPointOnSegment(GeoPoint p, GeoPoint a, GeoPoint b)
    {
        var cross = ((p.Lat - a.Lat) * (b.Lon - a.Lon)) - ((p.Lon - a.Lon) * (b.Lat - a.Lat));
        if (Math.Abs(cross) > BoundaryEpsilon)
        {
            return false;
        }

        var dot = ((p.Lon - a.Lon) * (b.Lon - a.Lon)) + ((p.Lat - a.Lat) * (b.Lat - a.Lat));
        if (dot < -BoundaryEpsilon)
        {
            return false;
        }

        var squaredLength = ((b.Lon - a.Lon) * (b.Lon - a.Lon)) + ((b.Lat - a.Lat) * (b.Lat - a.Lat));
        return dot <= squaredLength + BoundaryEpsilon;
    }
}
