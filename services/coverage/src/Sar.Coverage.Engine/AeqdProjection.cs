namespace Sar.Coverage.Engine;

/// <summary>
/// Azimuthal Equidistant projection centered on an incident's projection origin (ADR-0018 rule 1).
/// Spherical formulas with the Gaussian mean radius sqrt(M * N) of the WGS 84 ellipsoid at the origin
/// latitude: the area scale is exact at the origin and the length error stays below about 0.4% for
/// search areas of a few kilometers (FR-601 AC 3 asks for 1%). Distances and bearings from the origin
/// are preserved.
/// </summary>
public sealed class AeqdProjection : IProjection
{
    private const double SemiMajorAxisM = 6378137.0;
    private const double EccentricitySquared = 0.00669437999014;
    private const double DegreesToRadians = Math.PI / 180.0;

    private readonly double _latitude0;
    private readonly double _longitude0;
    private readonly double _sinLatitude0;
    private readonly double _cosLatitude0;

    public AeqdProjection(double originLatitude, double originLongitude)
    {
        if (originLatitude is < -90 or > 90 || double.IsNaN(originLatitude))
        {
            throw new ArgumentOutOfRangeException(nameof(originLatitude));
        }

        if (originLongitude is < -180 or > 180 || double.IsNaN(originLongitude))
        {
            throw new ArgumentOutOfRangeException(nameof(originLongitude));
        }

        OriginLatitude = originLatitude;
        OriginLongitude = originLongitude;
        _latitude0 = originLatitude * DegreesToRadians;
        _longitude0 = originLongitude * DegreesToRadians;
        _sinLatitude0 = Math.Sin(_latitude0);
        _cosLatitude0 = Math.Cos(_latitude0);

        var w = 1.0 - (EccentricitySquared * _sinLatitude0 * _sinLatitude0);
        var meridionalRadius = SemiMajorAxisM * (1.0 - EccentricitySquared) / Math.Pow(w, 1.5);
        var primeVerticalRadius = SemiMajorAxisM / Math.Sqrt(w);
        RadiusM = Math.Sqrt(meridionalRadius * primeVerticalRadius);
    }

    public double OriginLatitude { get; }

    public double OriginLongitude { get; }

    /// <summary>Sphere radius used by the projection (meters).</summary>
    public double RadiusM { get; }

    public (double X, double Y) Forward(double latitude, double longitude)
    {
        var phi = latitude * DegreesToRadians;
        var dLambda = (longitude * DegreesToRadians) - _longitude0;
        var sinPhi = Math.Sin(phi);
        var cosPhi = Math.Cos(phi);
        var cosDLambda = Math.Cos(dLambda);

        var cosC = Math.Clamp((_sinLatitude0 * sinPhi) + (_cosLatitude0 * cosPhi * cosDLambda), -1.0, 1.0);
        var c = Math.Acos(cosC);
        var k = c < 1e-12 ? 1.0 : c / Math.Sin(c);

        var x = RadiusM * k * cosPhi * Math.Sin(dLambda);
        var y = RadiusM * k * ((_cosLatitude0 * sinPhi) - (_sinLatitude0 * cosPhi * cosDLambda));
        return (x, y);
    }

    public (double Latitude, double Longitude) Inverse(double x, double y)
    {
        var rho = Math.Sqrt((x * x) + (y * y));
        if (rho < 1e-12)
        {
            return (OriginLatitude, OriginLongitude);
        }

        var c = rho / RadiusM;
        var sinC = Math.Sin(c);
        var cosC = Math.Cos(c);

        var phi = Math.Asin(Math.Clamp((cosC * _sinLatitude0) + (y * sinC * _cosLatitude0 / rho), -1.0, 1.0));
        var lambda = _longitude0 + Math.Atan2(
            x * sinC,
            (rho * _cosLatitude0 * cosC) - (y * _sinLatitude0 * sinC));
        return (phi / DegreesToRadians, lambda / DegreesToRadians);
    }
}
