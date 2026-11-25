namespace Sar.Simulator.Core;

/// <summary>
/// Correlated random-walk movement model constrained to an <see cref="ISearchArea"/> (ADR-0011 section 4, FR-513 AC 2).
/// Guarantees that every produced position lies inside the configured area.
/// </summary>
public sealed class RandomWalkMovementModel : IMovementModel
{
    private const int BoundaryRetryAttempts = 8;
    private const int BinarySearchIterations = 24;

    private readonly ISearchArea _area;
    private readonly IRandomSource _random;
    private readonly RandomWalkOptions _options;

    public RandomWalkMovementModel(ISearchArea area, IRandomSource random, RandomWalkOptions? options = null)
    {
        ArgumentNullException.ThrowIfNull(area);
        ArgumentNullException.ThrowIfNull(random);

        _options = options ?? new RandomWalkOptions();
        _options.Validate();

        _area = area;
        _random = random;

        var startPosition = _options.StartPosition ?? _area.SamplePoint(_random);
        if (!_area.Contains(startPosition))
        {
            throw new ArgumentOutOfRangeException(nameof(options), "StartPosition must lie inside the configured search area.");
        }

        var initialHeading = _options.InitialHeadingDeg is not null
            ? GeoMath.NormalizeHeading(_options.InitialHeadingDeg.Value)
            : _random.NextDouble(0.0, 360.0);
        var initialSpeed = _random.NextDouble(_options.MinSpeedMps, _options.MaxSpeedMps);
        var initialAccuracy = _random.NextDouble(_options.HorizontalAccuracyMinM, _options.HorizontalAccuracyMaxM);

        Current = new MovementSample(startPosition, initialSpeed, initialHeading, initialAccuracy);
    }

    public MovementSample Current { get; private set; }

    public MovementSample Advance(TimeSpan elapsed)
    {
        if (elapsed < TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(nameof(elapsed), elapsed, "Elapsed time must be non-negative.");
        }

        if (elapsed == TimeSpan.Zero)
        {
            return Current;
        }

        var dtSeconds = elapsed.TotalSeconds;
        var targetSpeed = NextSpeed(Current.SpeedMps);
        var maxTurnDeg = Math.Min(180.0, _options.MaxTurnRateDegPerSec * dtSeconds);
        var headingDelta = maxTurnDeg > 0.0 ? _random.NextDouble(-maxTurnDeg, maxTurnDeg) : 0.0;
        var candidateHeading = GeoMath.NormalizeHeading(Current.HeadingDeg + headingDelta);

        var requestedDistance = targetSpeed * dtSeconds;
        var (nextPosition, effectiveHeading, effectiveDistance) = StepWithinArea(Current.Position, candidateHeading, requestedDistance);
        var effectiveSpeed = dtSeconds > 0.0 ? effectiveDistance / dtSeconds : 0.0;
        var accuracy = _random.NextDouble(_options.HorizontalAccuracyMinM, _options.HorizontalAccuracyMaxM);

        Current = new MovementSample(nextPosition, effectiveSpeed, effectiveHeading, accuracy);
        return Current;
    }

    private double NextSpeed(double currentSpeed)
    {
        if (_options.MinSpeedMps == _options.MaxSpeedMps)
        {
            return _options.MinSpeedMps;
        }

        // Smooth speed drift bounded within [MinSpeedMps, MaxSpeedMps].
        var span = _options.MaxSpeedMps - _options.MinSpeedMps;
        var delta = _random.NextDouble(-0.25 * span, 0.25 * span);
        return Math.Clamp(currentSpeed + delta, _options.MinSpeedMps, _options.MaxSpeedMps);
    }

    private (GeoPoint Position, double HeadingDeg, double DistanceMeters) StepWithinArea(
        GeoPoint origin,
        double headingDeg,
        double distanceMeters)
    {
        if (distanceMeters <= 0.0)
        {
            return (origin, headingDeg, 0.0);
        }

        var directCandidate = GeoMath.DestinationPoint(origin, headingDeg, distanceMeters);
        if (_area.Contains(directCandidate))
        {
            return (directCandidate, headingDeg, distanceMeters);
        }

        // Steer back toward the interior reference point with randomized deflection.
        var inwardBearing = GeoMath.BearingDegrees(origin, _area.InteriorPoint);
        for (var attempt = 0; attempt < BoundaryRetryAttempts; attempt++)
        {
            var jitter = _random.NextDouble(-60.0, 60.0);
            var retryHeading = GeoMath.NormalizeHeading(inwardBearing + jitter);
            var scale = attempt < 4 ? 1.0 : 0.5;
            var scaledDistance = distanceMeters * scale;
            var candidate = GeoMath.DestinationPoint(origin, retryHeading, scaledDistance);
            if (_area.Contains(candidate))
            {
                return (candidate, retryHeading, scaledDistance);
            }
        }

        // Step distance may exceed the remaining span inside the area; binary-search along the inward ray.
        var clampedDistance = FindMaximumContainedDistance(origin, inwardBearing, distanceMeters);
        if (clampedDistance > 0.0)
        {
            var clampedPosition = GeoMath.DestinationPoint(origin, inwardBearing, clampedDistance);
            if (_area.Contains(clampedPosition))
            {
                return (clampedPosition, inwardBearing, clampedDistance);
            }
        }

        // Fallback: remain at the current guaranteed-valid position facing inward.
        return (origin, inwardBearing, 0.0);
    }

    private double FindMaximumContainedDistance(GeoPoint origin, double bearingDeg, double maxDistanceMeters)
    {
        var low = 0.0;
        var high = maxDistanceMeters;

        for (var i = 0; i < BinarySearchIterations; i++)
        {
            var mid = (low + high) * 0.5;
            var candidate = GeoMath.DestinationPoint(origin, bearingDeg, mid);
            if (_area.Contains(candidate))
            {
                low = mid;
            }
            else
            {
                high = mid;
            }
        }

        return low;
    }
}
