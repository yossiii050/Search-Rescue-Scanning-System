namespace Sar.Simulator.Core;

public static class GeoMath
{
    // IUGG mean WGS 84 Earth radius in meters.
    public const double EarthRadiusMeters = 6_371_008.8;

    public static double DistanceMeters(GeoPoint from, GeoPoint to)
    {
        var lat1 = DegreesToRadians(from.Lat);
        var lat2 = DegreesToRadians(to.Lat);
        var dLat = lat2 - lat1;
        var dLon = DegreesToRadians(to.Lon - from.Lon);

        var sinHalfLat = Math.Sin(dLat * 0.5);
        var sinHalfLon = Math.Sin(dLon * 0.5);

        var a = (sinHalfLat * sinHalfLat) + (Math.Cos(lat1) * Math.Cos(lat2) * sinHalfLon * sinHalfLon);
        var clamped = Math.Clamp(a, 0.0, 1.0);
        var c = 2.0 * Math.Atan2(Math.Sqrt(clamped), Math.Sqrt(1.0 - clamped));

        return EarthRadiusMeters * c;
    }

    public static GeoPoint DestinationPoint(GeoPoint origin, double bearingDeg, double distanceMeters)
    {
        if (distanceMeters <= 0.0)
        {
            return origin;
        }

        var angularDistance = distanceMeters / EarthRadiusMeters;
        var bearingRad = DegreesToRadians(NormalizeHeading(bearingDeg));
        var lat1 = DegreesToRadians(origin.Lat);
        var lon1 = DegreesToRadians(origin.Lon);

        var sinLat1 = Math.Sin(lat1);
        var cosLat1 = Math.Cos(lat1);
        var sinDist = Math.Sin(angularDistance);
        var cosDist = Math.Cos(angularDistance);

        var sinLat2 = Math.Clamp((sinLat1 * cosDist) + (cosLat1 * sinDist * Math.Cos(bearingRad)), -1.0, 1.0);
        var lat2 = Math.Asin(sinLat2);

        var y = Math.Sin(bearingRad) * sinDist * cosLat1;
        var x = cosDist - (sinLat1 * sinLat2);
        var lon2 = lon1 + Math.Atan2(y, x);

        var latDeg = Math.Clamp(RadiansToDegrees(lat2), -90.0, 90.0);
        var lonDeg = NormalizeLongitude(RadiansToDegrees(lon2));

        return new GeoPoint(latDeg, lonDeg);
    }

    public static double BearingDegrees(GeoPoint from, GeoPoint to)
    {
        var lat1 = DegreesToRadians(from.Lat);
        var lat2 = DegreesToRadians(to.Lat);
        var dLon = DegreesToRadians(to.Lon - from.Lon);

        var y = Math.Sin(dLon) * Math.Cos(lat2);
        var x = (Math.Cos(lat1) * Math.Sin(lat2)) - (Math.Sin(lat1) * Math.Cos(lat2) * Math.Cos(dLon));

        return NormalizeHeading(RadiansToDegrees(Math.Atan2(y, x)));
    }

    public static double NormalizeHeading(double degrees)
    {
        var normalized = degrees % 360.0;
        if (normalized < 0.0)
        {
            normalized += 360.0;
        }

        // Guard against -0.0 or floating-point rounding reaching exactly 360.0.
        return normalized >= 360.0 || normalized == 0.0 ? 0.0 : normalized;
    }

    public static (double EastMeters, double NorthMeters) ToLocalMeters(GeoPoint origin, GeoPoint point)
    {
        var dLatRad = DegreesToRadians(point.Lat - origin.Lat);
        var dLonRad = DegreesToRadians(point.Lon - origin.Lon);
        var cosOriginLat = Math.Cos(DegreesToRadians(origin.Lat));

        var northMeters = dLatRad * EarthRadiusMeters;
        var eastMeters = dLonRad * EarthRadiusMeters * cosOriginLat;
        return (eastMeters, northMeters);
    }

    public static GeoPoint FromLocalMeters(GeoPoint origin, double eastMeters, double northMeters)
    {
        var cosOriginLat = Math.Max(1e-12, Math.Cos(DegreesToRadians(origin.Lat)));
        var dLatDeg = RadiansToDegrees(northMeters / EarthRadiusMeters);
        var dLonDeg = RadiansToDegrees(eastMeters / (EarthRadiusMeters * cosOriginLat));

        var latDeg = Math.Clamp(origin.Lat + dLatDeg, -90.0, 90.0);
        var lonDeg = NormalizeLongitude(origin.Lon + dLonDeg);
        return new GeoPoint(latDeg, lonDeg);
    }

    private static double NormalizeLongitude(double degrees)
    {
        var normalized = ((degrees + 180.0) % 360.0 + 360.0) % 360.0 - 180.0;
        return Math.Clamp(normalized, -180.0, 180.0);
    }

    private static double DegreesToRadians(double degrees) => degrees * (Math.PI / 180.0);

    private static double RadiansToDegrees(double radians) => radians * (180.0 / Math.PI);
}
