namespace Sar.Simulator.Core;

/// <summary>
/// Lane-sweep (boustrophedon) movement model constrained to a searcher's assigned strip of an <see cref="ISearchArea"/>
/// (S3-10, ADR-0011 section 4, FR-514, NFR-1105). The search area is divided into <see cref="LaneSweepOptions.SearcherCount"/>
/// parallel north-south strips; this searcher sweeps its strip (<see cref="LaneSweepOptions.SearcherIndex"/>) in lanes spaced by
/// <see cref="LaneSweepOptions.LaneSpacingMeters"/> at walking speed, reversing across its strip when reaching the last lane.
/// </summary>
public sealed class LaneSweepMovementModel : IMovementModel
{
    private const double RadiusMarginFactor = 0.98;
    private const double MinLaneHalfSpanMeters = 0.5;
    private const int BinarySearchIterations = 24;

    private readonly ISearchArea _area;
    private readonly IRandomSource _random;
    private readonly LaneSweepOptions _options;
    private readonly GeoPoint _origin;
    private readonly double[] _laneX;
    private readonly (double MinY, double MaxY)[] _laneSpans;

    private int _currentLaneIndex;
    private int _laneStepDirection;
    private int _verticalDirection;
    private double _currentX;
    private double _currentY;
    private bool _transitioningBetweenLanes;
    private int _targetLaneIndex;
    private double _targetY;

    public LaneSweepMovementModel(ISearchArea area, IRandomSource random, LaneSweepOptions? options = null)
    {
        ArgumentNullException.ThrowIfNull(area);
        ArgumentNullException.ThrowIfNull(random);

        _options = options ?? new LaneSweepOptions();
        _options.Validate();

        _area = area;
        _random = random;
        _origin = area.InteriorPoint;

        var (minX, maxX, minY, maxY) = DetermineAreaBounds(area, _origin);
        var totalWidth = maxX - minX;
        var stripWidth = totalWidth / _options.SearcherCount;

        StripMinEastMeters = minX + (_options.SearcherIndex * stripWidth);
        StripMaxEastMeters = StripMinEastMeters + stripWidth;

        _laneX = BuildLaneXCoordinates(StripMinEastMeters, StripMaxEastMeters, _options.LaneSpacingMeters);
        _laneSpans = new (double MinY, double MaxY)[_laneX.Length];
        for (var i = 0; i < _laneX.Length; i++)
        {
            _laneSpans[i] = ComputeVerticalSpan(_laneX[i], minY, maxY);
        }

        _currentLaneIndex = 0;
        _laneStepDirection = 1;
        _verticalDirection = (_random.NextDouble() < 0.5) ? 1 : -1;
        _currentX = _laneX[0];
        var (startMinY, startMaxY) = _laneSpans[0];
        var initialFraction = _random.NextDouble(0.0, 0.25);
        _currentY = _verticalDirection > 0
            ? startMinY + ((startMaxY - startMinY) * initialFraction)
            : startMaxY - ((startMaxY - startMinY) * initialFraction);

        var initialHeading = _verticalDirection > 0 ? 0.0 : 180.0;
        var initialSpeed = NextSpeed(_random.NextDouble(_options.MinSpeedMps, _options.MaxSpeedMps));
        var initialAccuracy = _random.NextDouble(_options.HorizontalAccuracyMinM, _options.HorizontalAccuracyMaxM);

        Current = new MovementSample(
            ToContainedGeoPoint(_currentX, _currentY),
            initialSpeed,
            initialHeading,
            initialAccuracy);
    }

    public MovementSample Current { get; private set; }

    /// <summary>Western boundary of this searcher's strip in local meters east of the area reference origin.</summary>
    public double StripMinEastMeters { get; }

    /// <summary>Eastern boundary of this searcher's strip in local meters east of the area reference origin.</summary>
    public double StripMaxEastMeters { get; }

    /// <summary>Configured lane x-coordinates (east meters from area reference origin) inside this searcher's strip.</summary>
    public IReadOnlyList<double> LaneEastCoordinatesMeters => _laneX;

    /// <summary>Projects a WGS 84 position into the local plane (meters east and north of the search area's reference origin).</summary>
    public (double EastMeters, double NorthMeters) ProjectToLocalMeters(GeoPoint point) =>
        GeoMath.ToLocalMeters(_origin, point);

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
        var remainingDistance = targetSpeed * dtSeconds;

        var startPoint = Current.Position;
        var lastHeading = Current.HeadingDeg;

        var guard = 0;
        while (remainingDistance > 1e-9 && guard++ < 64)
        {
            if (_transitioningBetweenLanes)
            {
                var targetX = _laneX[_targetLaneIndex];
                var dx = targetX - _currentX;
                var dy = _targetY - _currentY;
                var distToLaneStart = Math.Sqrt((dx * dx) + (dy * dy));

                if (distToLaneStart <= 1e-9)
                {
                    _currentLaneIndex = _targetLaneIndex;
                    _currentX = targetX;
                    _currentY = _targetY;
                    _transitioningBetweenLanes = false;
                    continue;
                }

                lastHeading = GeoMath.NormalizeHeading(Math.Atan2(dx, dy) * (180.0 / Math.PI));
                if (remainingDistance < distToLaneStart)
                {
                    var ratio = remainingDistance / distToLaneStart;
                    _currentX += dx * ratio;
                    _currentY += dy * ratio;
                    remainingDistance = 0.0;
                }
                else
                {
                    _currentX = targetX;
                    _currentY = _targetY;
                    remainingDistance -= distToLaneStart;
                    _currentLaneIndex = _targetLaneIndex;
                    _transitioningBetweenLanes = false;
                }
            }
            else
            {
                var (minY, maxY) = _laneSpans[_currentLaneIndex];
                var endY = _verticalDirection > 0 ? maxY : minY;
                var dy = endY - _currentY;
                var distAlongLane = Math.Abs(dy);

                lastHeading = _verticalDirection > 0 ? 0.0 : 180.0;
                if (remainingDistance < distAlongLane)
                {
                    _currentY += _verticalDirection * remainingDistance;
                    remainingDistance = 0.0;
                }
                else
                {
                    _currentY = endY;
                    remainingDistance -= distAlongLane;
                    BeginNextLaneTransition();
                }
            }
        }

        var nextPosition = ToContainedGeoPoint(_currentX, _currentY);
        var effectiveDistance = GeoMath.DistanceMeters(startPoint, nextPosition);
        var effectiveSpeed = dtSeconds > 0.0 ? effectiveDistance / dtSeconds : 0.0;
        var effectiveHeading = effectiveDistance > 1e-3 ? GeoMath.BearingDegrees(startPoint, nextPosition) : lastHeading;
        var accuracy = _random.NextDouble(_options.HorizontalAccuracyMinM, _options.HorizontalAccuracyMaxM);

        Current = new MovementSample(nextPosition, effectiveSpeed, effectiveHeading, accuracy);
        return Current;
    }

    private void BeginNextLaneTransition()
    {
        _verticalDirection = -_verticalDirection;

        if (_laneX.Length <= 1)
        {
            return;
        }

        var nextLane = _currentLaneIndex + _laneStepDirection;
        if (nextLane < 0 || nextLane >= _laneX.Length)
        {
            _laneStepDirection = -_laneStepDirection;
            nextLane = _currentLaneIndex + _laneStepDirection;
        }

        _targetLaneIndex = Math.Clamp(nextLane, 0, _laneX.Length - 1);
        var (nextMinY, nextMaxY) = _laneSpans[_targetLaneIndex];
        _targetY = _verticalDirection > 0 ? nextMinY : nextMaxY;
        _transitioningBetweenLanes = true;
    }

    private double NextSpeed(double currentSpeed)
    {
        if (_options.MinSpeedMps == _options.MaxSpeedMps)
        {
            return _options.MinSpeedMps;
        }

        var span = _options.MaxSpeedMps - _options.MinSpeedMps;
        var delta = _random.NextDouble(-0.20 * span, 0.20 * span);
        return Math.Clamp(currentSpeed + delta, _options.MinSpeedMps, _options.MaxSpeedMps);
    }

    private static double[] BuildLaneXCoordinates(double stripMinX, double stripMaxX, double laneSpacing)
    {
        var stripWidth = stripMaxX - stripMinX;
        var firstX = stripMinX + (0.5 * laneSpacing);
        if (firstX > stripMaxX - (0.5 * laneSpacing))
        {
            // Strip is narrower than one lane spacing: place a single lane along the strip centerline.
            return [(stripMinX + stripMaxX) * 0.5];
        }

        var count = (int)Math.Floor((stripWidth - laneSpacing) / laneSpacing) + 1;
        var usedSpan = (count - 1) * laneSpacing;
        var startOffset = (stripWidth - usedSpan) * 0.5;

        var lanes = new double[count];
        for (var i = 0; i < count; i++)
        {
            lanes[i] = stripMinX + startOffset + (i * laneSpacing);
        }

        return lanes;
    }

    private static (double MinX, double MaxX, double MinY, double MaxY) DetermineAreaBounds(ISearchArea area, GeoPoint origin)
    {
        if (area is CircularSearchArea circle)
        {
            var r = circle.RadiusMeters * RadiusMarginFactor;
            return (-r, r, -r, r);
        }

        if (area is BoundingBoxSearchArea box)
        {
            var sw = GeoMath.ToLocalMeters(origin, new GeoPoint(box.MinLat, box.MinLon));
            var ne = GeoMath.ToLocalMeters(origin, new GeoPoint(box.MaxLat, box.MaxLon));
            var marginX = Math.Max(0.01, (ne.EastMeters - sw.EastMeters) * 0.01);
            var marginY = Math.Max(0.01, (ne.NorthMeters - sw.NorthMeters) * 0.01);
            return (sw.EastMeters + marginX, ne.EastMeters - marginX, sw.NorthMeters + marginY, ne.NorthMeters - marginY);
        }

        if (area is PolygonSearchArea polygon)
        {
            var minX = double.PositiveInfinity;
            var maxX = double.NegativeInfinity;
            var minY = double.PositiveInfinity;
            var maxY = double.NegativeInfinity;
            foreach (var v in polygon.Vertices)
            {
                var (x, y) = GeoMath.ToLocalMeters(origin, v);
                minX = Math.Min(minX, x);
                maxX = Math.Max(maxX, x);
                minY = Math.Min(minY, y);
                maxY = Math.Max(maxY, y);
            }

            return (minX, maxX, minY, maxY);
        }

        // Generic fallback: probe outward along cardinal axes from origin.
        var east = ProbeExtent(area, origin, 1.0, 0.0);
        var west = ProbeExtent(area, origin, -1.0, 0.0);
        var north = ProbeExtent(area, origin, 0.0, 1.0);
        var south = ProbeExtent(area, origin, 0.0, -1.0);
        return (-west, east, -south, north);
    }

    private static double ProbeExtent(ISearchArea area, GeoPoint origin, double dirX, double dirY)
    {
        var low = 0.0;
        var high = 10_000.0;
        for (var i = 0; i < BinarySearchIterations; i++)
        {
            var mid = (low + high) * 0.5;
            var candidate = GeoMath.FromLocalMeters(origin, dirX * mid, dirY * mid);
            if (area.Contains(candidate))
            {
                low = mid;
            }
            else
            {
                high = mid;
            }
        }

        return Math.Max(1.0, low * RadiusMarginFactor);
    }

    private (double MinY, double MaxY) ComputeVerticalSpan(double x, double areaMinY, double areaMaxY)
    {
        if (_area is CircularSearchArea circle)
        {
            var effectiveR = circle.RadiusMeters * RadiusMarginFactor;
            var inside = (effectiveR * effectiveR) - (x * x);
            var halfChord = inside > (MinLaneHalfSpanMeters * MinLaneHalfSpanMeters)
                ? Math.Sqrt(inside)
                : Math.Min(MinLaneHalfSpanMeters, effectiveR * 0.25);
            return (-halfChord, halfChord);
        }

        if (_area is BoundingBoxSearchArea)
        {
            return (areaMinY, areaMaxY);
        }

        // General area: sample along vertical line x in [areaMinY, areaMaxY] to find contained span.
        const int samples = 64;
        double? firstY = null;
        double? lastY = null;
        for (var i = 0; i <= samples; i++)
        {
            var y = areaMinY + ((areaMaxY - areaMinY) * i / samples);
            if (_area.Contains(GeoMath.FromLocalMeters(_origin, x, y)))
            {
                firstY ??= y;
                lastY = y;
            }
        }

        if (firstY is not null && lastY is not null && lastY.Value >= firstY.Value)
        {
            return (firstY.Value, lastY.Value);
        }

        return (0.0, 0.0);
    }

    private GeoPoint ToContainedGeoPoint(double eastMeters, double northMeters)
    {
        var candidate = GeoMath.FromLocalMeters(_origin, eastMeters, northMeters);
        if (_area.Contains(candidate))
        {
            return candidate;
        }

        // Binary-search along the segment toward the interior origin if spherical curvature pushed candidate slightly outside.
        var low = 0.0;
        var high = 1.0;
        var best = _origin;
        for (var i = 0; i < BinarySearchIterations; i++)
        {
            var mid = (low + high) * 0.5;
            var p = GeoMath.FromLocalMeters(_origin, eastMeters * mid, northMeters * mid);
            if (_area.Contains(p))
            {
                best = p;
                low = mid;
            }
            else
            {
                high = mid;
            }
        }

        return best;
    }
}
