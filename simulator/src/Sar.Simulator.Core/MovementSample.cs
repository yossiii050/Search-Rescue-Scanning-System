namespace Sar.Simulator.Core;

/// <summary>
/// Instantaneous kinematic state emitted by an <see cref="IMovementModel"/>.
/// </summary>
public sealed record MovementSample
{
    public MovementSample(
        GeoPoint position,
        double speedMps,
        double headingDeg,
        double horizontalAccuracyM,
        double? altitudeM = null,
        string? altitudeReference = null,
        double? verticalAccuracyM = null)
    {
        if (!double.IsFinite(speedMps) || speedMps < 0.0)
        {
            throw new ArgumentOutOfRangeException(nameof(speedMps), speedMps, "Speed must be finite and non-negative.");
        }

        if (!double.IsFinite(headingDeg) || headingDeg < 0.0 || headingDeg > 360.0)
        {
            throw new ArgumentOutOfRangeException(nameof(headingDeg), headingDeg, "Heading must be finite and within [0, 360].");
        }

        if (!double.IsFinite(horizontalAccuracyM) || horizontalAccuracyM <= 0.0)
        {
            throw new ArgumentOutOfRangeException(
                nameof(horizontalAccuracyM),
                horizontalAccuracyM,
                "Horizontal accuracy must be finite and strictly positive.");
        }

        if (altitudeM is not null)
        {
            if (!double.IsFinite(altitudeM.Value))
            {
                throw new ArgumentOutOfRangeException(nameof(altitudeM), altitudeM, "Altitude must be finite.");
            }

            if (string.IsNullOrWhiteSpace(altitudeReference))
            {
                throw new ArgumentException("Altitude reference is required when altitude is present.", nameof(altitudeReference));
            }
        }

        if (verticalAccuracyM is not null && (!double.IsFinite(verticalAccuracyM.Value) || verticalAccuracyM.Value <= 0.0))
        {
            throw new ArgumentOutOfRangeException(
                nameof(verticalAccuracyM),
                verticalAccuracyM,
                "Vertical accuracy must be finite and strictly positive.");
        }

        Position = position;
        SpeedMps = speedMps;
        HeadingDeg = headingDeg;
        HorizontalAccuracyM = horizontalAccuracyM;
        AltitudeM = altitudeM;
        AltitudeReference = altitudeReference;
        VerticalAccuracyM = verticalAccuracyM;
    }

    public GeoPoint Position { get; }

    public double SpeedMps { get; }

    public double HeadingDeg { get; }

    public double HorizontalAccuracyM { get; }

    public double? AltitudeM { get; }

    public string? AltitudeReference { get; }

    public double? VerticalAccuracyM { get; }
}
