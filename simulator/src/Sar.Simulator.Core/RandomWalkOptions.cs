namespace Sar.Simulator.Core;

/// <summary>
/// Configuration for <see cref="RandomWalkMovementModel"/>.
/// Defaults model an on-foot SAR searcher (0.8-1.6 m/s, below NFR-402's 10 km/h on-foot threshold).
/// </summary>
public sealed record RandomWalkOptions
{
    public double MinSpeedMps { get; init; } = 0.8;

    public double MaxSpeedMps { get; init; } = 1.6;

    public double MaxTurnRateDegPerSec { get; init; } = 25.0;

    public double HorizontalAccuracyMinM { get; init; } = 3.0;

    public double HorizontalAccuracyMaxM { get; init; } = 8.0;

    public GeoPoint? StartPosition { get; init; }

    public double? InitialHeadingDeg { get; init; }

    public void Validate()
    {
        if (!double.IsFinite(MinSpeedMps) || MinSpeedMps < 0.0)
        {
            throw new ArgumentOutOfRangeException(nameof(MinSpeedMps), MinSpeedMps, "Minimum walking speed must be finite and non-negative.");
        }

        if (!double.IsFinite(MaxSpeedMps) || MaxSpeedMps < MinSpeedMps)
        {
            throw new ArgumentOutOfRangeException(
                nameof(MaxSpeedMps),
                MaxSpeedMps,
                "Maximum walking speed must be finite and greater than or equal to minimum speed.");
        }

        if (!double.IsFinite(MaxTurnRateDegPerSec) || MaxTurnRateDegPerSec < 0.0)
        {
            throw new ArgumentOutOfRangeException(
                nameof(MaxTurnRateDegPerSec),
                MaxTurnRateDegPerSec,
                "Maximum turn rate must be finite and non-negative.");
        }

        if (!double.IsFinite(HorizontalAccuracyMinM) || HorizontalAccuracyMinM <= 0.0)
        {
            throw new ArgumentOutOfRangeException(
                nameof(HorizontalAccuracyMinM),
                HorizontalAccuracyMinM,
                "Minimum horizontal accuracy must be finite and strictly positive.");
        }

        if (!double.IsFinite(HorizontalAccuracyMaxM) || HorizontalAccuracyMaxM < HorizontalAccuracyMinM)
        {
            throw new ArgumentOutOfRangeException(
                nameof(HorizontalAccuracyMaxM),
                HorizontalAccuracyMaxM,
                "Maximum horizontal accuracy must be finite and greater than or equal to minimum accuracy.");
        }

        if (InitialHeadingDeg is not null && (!double.IsFinite(InitialHeadingDeg.Value) || InitialHeadingDeg.Value < 0.0 || InitialHeadingDeg.Value > 360.0))
        {
            throw new ArgumentOutOfRangeException(
                nameof(InitialHeadingDeg),
                InitialHeadingDeg,
                "Initial heading must be finite and within [0, 360].");
        }
    }
}
