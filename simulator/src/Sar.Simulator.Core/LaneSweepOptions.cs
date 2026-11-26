namespace Sar.Simulator.Core;

/// <summary>
/// Configuration for <see cref="LaneSweepMovementModel"/> (S3-10, FR-514, NFR-1105).
/// The circular search area is partitioned into <see cref="SearcherCount"/> parallel north-south strips;
/// the searcher sweeps its assigned strip (<see cref="SearcherIndex"/>) in lanes spaced by
/// <see cref="LaneSpacingMeters"/> (default: 20 m incident sweep width, ICD-004 v0.2 section 1.6) at walking speed.
/// </summary>
public sealed record LaneSweepOptions
{
    public const double DefaultIncidentSweepWidthMeters = 20.0;

    /// <summary>Zero-based index of this searcher in the run (<c>0 .. SearcherCount - 1</c>).</summary>
    public int SearcherIndex { get; init; }

    /// <summary>Total number of searchers sharing the search area (<c>&gt;= 1</c>).</summary>
    public int SearcherCount { get; init; } = 1;

    /// <summary>Spacing between adjacent sweep lanes in meters (default: 20 m incident sweep width).</summary>
    public double LaneSpacingMeters { get; init; } = DefaultIncidentSweepWidthMeters;

    /// <summary>Minimum walking speed in m/s (default 1.2 m/s, below NFR-402's 10 km/h on-foot threshold).</summary>
    public double MinSpeedMps { get; init; } = 1.2;

    /// <summary>Maximum walking speed in m/s (default 1.5 m/s, below NFR-402's 10 km/h on-foot threshold).</summary>
    public double MaxSpeedMps { get; init; } = 1.5;

    /// <summary>Minimum reported horizontal accuracy in meters (default 3 m).</summary>
    public double HorizontalAccuracyMinM { get; init; } = 3.0;

    /// <summary>Maximum reported horizontal accuracy in meters (default 8 m).</summary>
    public double HorizontalAccuracyMaxM { get; init; } = 8.0;

    public void Validate()
    {
        if (SearcherCount < 1)
        {
            throw new ArgumentOutOfRangeException(
                nameof(SearcherCount),
                SearcherCount,
                "SearcherCount must be at least 1.");
        }

        if (SearcherIndex < 0 || SearcherIndex >= SearcherCount)
        {
            throw new ArgumentOutOfRangeException(
                nameof(SearcherIndex),
                SearcherIndex,
                "SearcherIndex must be within [0, SearcherCount - 1].");
        }

        if (!double.IsFinite(LaneSpacingMeters) || LaneSpacingMeters <= 0.0)
        {
            throw new ArgumentOutOfRangeException(
                nameof(LaneSpacingMeters),
                LaneSpacingMeters,
                "LaneSpacingMeters must be finite and strictly positive.");
        }

        if (!double.IsFinite(MinSpeedMps) || MinSpeedMps <= 0.0)
        {
            throw new ArgumentOutOfRangeException(
                nameof(MinSpeedMps),
                MinSpeedMps,
                "MinSpeedMps must be finite and strictly positive.");
        }

        if (!double.IsFinite(MaxSpeedMps) || MaxSpeedMps < MinSpeedMps)
        {
            throw new ArgumentOutOfRangeException(
                nameof(MaxSpeedMps),
                MaxSpeedMps,
                "MaxSpeedMps must be finite and greater than or equal to MinSpeedMps.");
        }

        if (!double.IsFinite(HorizontalAccuracyMinM) || HorizontalAccuracyMinM <= 0.0)
        {
            throw new ArgumentOutOfRangeException(
                nameof(HorizontalAccuracyMinM),
                HorizontalAccuracyMinM,
                "HorizontalAccuracyMinM must be finite and strictly positive.");
        }

        if (!double.IsFinite(HorizontalAccuracyMaxM) || HorizontalAccuracyMaxM < HorizontalAccuracyMinM)
        {
            throw new ArgumentOutOfRangeException(
                nameof(HorizontalAccuracyMaxM),
                HorizontalAccuracyMaxM,
                "HorizontalAccuracyMaxM must be finite and greater than or equal to HorizontalAccuracyMinM.");
        }
    }
}
