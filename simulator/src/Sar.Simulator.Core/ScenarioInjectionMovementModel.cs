namespace Sar.Simulator.Core;

/// <summary>
/// Wraps an inner <see cref="IMovementModel"/> and applies deterministic per-searcher scenario injections
/// (S3-10, ADR-0011 section 4, NFR-1105): <c>speed-burst</c>, single-sample impossible <c>jump</c>, and
/// <c>degrade-accuracy</c>.
/// </summary>
public sealed class ScenarioInjectionMovementModel : IMovementModel
{
    private readonly Lock _gate = new();
    private readonly IMovementModel _inner;

    private double? _speedBurstMps;
    private TimeSpan _speedBurstRemaining;
    private double? _pendingJumpDistanceM;
    private double? _degradedAccuracyM;
    private TimeSpan _degradedAccuracyRemaining;

    public ScenarioInjectionMovementModel(IMovementModel inner)
    {
        ArgumentNullException.ThrowIfNull(inner);
        _inner = inner;
        Current = inner.Current;
    }

    public IMovementModel Inner => _inner;

    public MovementSample Current { get; private set; }

    /// <summary>
    /// Injects a speed burst at <paramref name="speedKmh"/> for <paramref name="duration"/>.
    /// Reports during the burst carry the requested speed and corresponding position displacement;
    /// normal walking resumes once the duration elapses.
    /// </summary>
    public void InjectSpeedBurst(double speedKmh, TimeSpan duration)
    {
        if (!double.IsFinite(speedKmh) || speedKmh <= 0.0)
        {
            throw new ArgumentOutOfRangeException(nameof(speedKmh), speedKmh, "Speed burst km/h must be finite and strictly positive.");
        }

        if (duration <= TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(nameof(duration), duration, "Speed burst duration must be strictly positive.");
        }

        lock (_gate)
        {
            _speedBurstMps = speedKmh / 3.6;
            _speedBurstRemaining = duration;
            Current = ApplyInitialSnapshotOverrides(_inner.Current);
        }
    }

    /// <summary>
    /// Injects a single-report position displacement of <paramref name="distanceMeters"/> along the current heading.
    /// The next sample is displaced by <paramref name="distanceMeters"/>, and subsequent samples resume on the
    /// underlying track (producing an impossible jump spike per FR-603 / ADR-0018 rule 3).
    /// </summary>
    public void InjectJump(double distanceMeters)
    {
        if (!double.IsFinite(distanceMeters) || distanceMeters <= 0.0)
        {
            throw new ArgumentOutOfRangeException(nameof(distanceMeters), distanceMeters, "Jump distance must be finite and strictly positive.");
        }

        lock (_gate)
        {
            _pendingJumpDistanceM = distanceMeters;
        }
    }

    /// <summary>
    /// Overrides the reported horizontal accuracy with <paramref name="accuracyMeters"/> for <paramref name="duration"/>.
    /// Once the duration elapses, reports return to the underlying movement model's accuracy.
    /// </summary>
    public void InjectDegradeAccuracy(double accuracyMeters, TimeSpan duration)
    {
        if (!double.IsFinite(accuracyMeters) || accuracyMeters <= 0.0)
        {
            throw new ArgumentOutOfRangeException(nameof(accuracyMeters), accuracyMeters, "Accuracy must be finite and strictly positive.");
        }

        if (duration <= TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(nameof(duration), duration, "Degrade accuracy duration must be strictly positive.");
        }

        lock (_gate)
        {
            _degradedAccuracyM = accuracyMeters;
            _degradedAccuracyRemaining = duration;
            Current = ApplyInitialSnapshotOverrides(_inner.Current);
        }
    }

    public MovementSample Advance(TimeSpan elapsed)
    {
        if (elapsed < TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(nameof(elapsed), elapsed, "Elapsed time must be non-negative.");
        }

        lock (_gate)
        {
            if (elapsed == TimeSpan.Zero)
            {
                return Current;
            }

            MovementSample baseSample;
            double? burstSpeedOverride = null;

            if (_speedBurstMps is { } burstMps && _speedBurstRemaining > TimeSpan.Zero)
            {
                var burstStep = elapsed <= _speedBurstRemaining ? elapsed : _speedBurstRemaining;
                var normalStep = elapsed - burstStep;

                var referenceSpeed = _inner.Current.SpeedMps > 0.05 ? _inner.Current.SpeedMps : 1.35;
                var scaledBurstElapsed = TimeSpan.FromSeconds(burstStep.TotalSeconds * (burstMps / referenceSpeed));
                baseSample = _inner.Advance(scaledBurstElapsed + normalStep);

                burstSpeedOverride = burstMps;
                _speedBurstRemaining -= burstStep;
                if (_speedBurstRemaining <= TimeSpan.Zero)
                {
                    _speedBurstMps = null;
                    _speedBurstRemaining = TimeSpan.Zero;
                }
            }
            else
            {
                baseSample = _inner.Advance(elapsed);
            }

            var position = baseSample.Position;
            var speedMps = burstSpeedOverride ?? baseSample.SpeedMps;
            var headingDeg = baseSample.HeadingDeg;
            var accuracyM = baseSample.HorizontalAccuracyM;

            if (_degradedAccuracyM is { } degradedM && _degradedAccuracyRemaining > TimeSpan.Zero)
            {
                accuracyM = degradedM;
                _degradedAccuracyRemaining -= elapsed;
                if (_degradedAccuracyRemaining <= TimeSpan.Zero)
                {
                    _degradedAccuracyM = null;
                    _degradedAccuracyRemaining = TimeSpan.Zero;
                }
            }

            if (_pendingJumpDistanceM is { } jumpMeters)
            {
                _pendingJumpDistanceM = null;
                position = GeoMath.DestinationPoint(baseSample.Position, headingDeg, jumpMeters);
                if (elapsed.TotalSeconds > 0.0)
                {
                    speedMps = Math.Max(speedMps, jumpMeters / elapsed.TotalSeconds);
                }
            }

            Current = new MovementSample(
                position,
                speedMps,
                headingDeg,
                accuracyM,
                baseSample.AltitudeM,
                baseSample.AltitudeReference,
                baseSample.VerticalAccuracyM);

            return Current;
        }
    }

    private MovementSample ApplyInitialSnapshotOverrides(MovementSample sample)
    {
        var speed = _speedBurstMps is { } burstMps && _speedBurstRemaining > TimeSpan.Zero
            ? burstMps
            : sample.SpeedMps;
        var accuracy = _degradedAccuracyM is { } degradedM && _degradedAccuracyRemaining > TimeSpan.Zero
            ? degradedM
            : sample.HorizontalAccuracyM;

        return new MovementSample(
            sample.Position,
            speed,
            sample.HeadingDeg,
            accuracy,
            sample.AltitudeM,
            sample.AltitudeReference,
            sample.VerticalAccuracyM);
    }
}
