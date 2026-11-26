namespace Sar.Coverage.Engine;

/// <summary>
/// Conversion between WGS 84 (latitude, longitude in degrees) and a local metric plane (meters).
/// The engine does all geometry work in the plane (ADR-0018 rule 1); storage and transport use WGS 84.
/// </summary>
public interface IProjection
{
    /// <summary>Latitude and longitude (degrees) to plane coordinates (meters).</summary>
    (double X, double Y) Forward(double latitude, double longitude);

    /// <summary>Plane coordinates (meters) to latitude and longitude (degrees).</summary>
    (double Latitude, double Longitude) Inverse(double x, double y);
}
