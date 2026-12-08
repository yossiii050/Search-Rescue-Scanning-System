using Sar.Contracts;

namespace Sar.Simulator.Core;

/// <summary>
/// A simulated location source that implements the canonical ICD-001 scanner interface solely through
/// the generated <see cref="TelemetryClient"/> (ADR-0011 section 4, NFR-1101, NFR-1105).
/// </summary>
public sealed class SimulatedLocationSource
{
    private const string SimulatorPlatform = "simulator";
    private const string StopCollectionMode = "stop";

    private readonly SimulatedSourceOptions _options;
    private readonly IMovementModel _movementModel;
    private readonly TelemetryClient _telemetryClient;
    private readonly IRandomSource _random;
    private readonly TimeProvider _timeProvider;
    private readonly ClientInfo _clientInfo;
    private readonly List<LocationReport> _buffer = [];

    private long _nextSequenceNumber;
    private double? _batteryPct;
    private bool? _isCharging;
    private DateTimeOffset? _lastSampleTime;
    private Guid? _pendingBatchId;
    private int _pendingBatchCount;

    public SimulatedLocationSource(
        SimulatedSourceOptions options,
        IMovementModel movementModel,
        TelemetryClient telemetryClient,
        IRandomSource random,
        TimeProvider timeProvider)
    {
        ArgumentNullException.ThrowIfNull(options);
        ArgumentNullException.ThrowIfNull(movementModel);
        ArgumentNullException.ThrowIfNull(telemetryClient);
        ArgumentNullException.ThrowIfNull(random);
        ArgumentNullException.ThrowIfNull(timeProvider);

        options.Validate();

        _options = options;
        _movementModel = movementModel;
        _telemetryClient = telemetryClient;
        _random = random;
        _timeProvider = timeProvider;
        _nextSequenceNumber = options.InitialSequenceNumber;
        _batteryPct = options.BatteryPct;
        _isCharging = options.IsCharging;

        SamplingInterval = options.SamplingInterval;
        UploadInterval = options.UploadInterval;
        CollectionMode = "scanning";
        _clientInfo = new ClientInfo
        {
            Platform = SimulatorPlatform,
            AppVersion = options.AppVersion,
        };
    }

    public string SourceId => _options.SourceId;

    public Guid ParticipationId => _options.ParticipationId;

    public long NextSequenceNumber => _nextSequenceNumber;

    public int BufferedReportCount => _buffer.Count;

    public TimeSpan SamplingInterval { get; private set; }

    public TimeSpan UploadInterval { get; private set; }

    public string CollectionMode { get; private set; }

    public Downlink? LastDownlink { get; private set; }

    /// <summary>The downlink messages of this participation, whichever way they arrived (batch response, pull, or push).</summary>
    public DownlinkInbox Inbox { get; } = new();

    /// <summary>The battery level reported with each location report and priority event (S7-10: drained to a critical level by a scenario step).</summary>
    public double? BatteryPct
    {
        get { lock (_priorityGate) { return _batteryPct; } }
    }

    public bool? IsCharging
    {
        get { lock (_priorityGate) { return _isCharging; } }
    }

    /// <summary>Sets the battery level and the charging flag the source reports from now on.</summary>
    public void SetBattery(double? pct, bool? charging = null)
    {
        if (pct is { } value && (!double.IsFinite(value) || value < 0.0 || value > 100.0))
        {
            throw new ArgumentOutOfRangeException(nameof(pct), pct, "Battery must be finite and within [0, 100].");
        }

        lock (_priorityGate)
        {
            _batteryPct = pct;
            _isCharging = charging ?? _isCharging;
        }
    }

    private readonly Lock _priorityGate = new();

    /// <summary>
    /// Sends one priority event through the generated client (ICD-001 section 3). Priority events go through telemetry only (S7-10); the position is the
    /// searcher's current one. The event id is drawn from the seeded source, so a run is deterministic and a retry with the same id is idempotent.
    /// </summary>
    public Task<PriorityEventResult> SendPriorityEventAsync(string type, string? text = null, Guid? cancelsEventId = null, Guid? eventId = null, CancellationToken cancellationToken = default) =>
        _telemetryClient.SendPriorityEventAsync(BuildPriorityEvent(type, text, cancelsEventId, eventId ?? _random.NextGuid()), cancellationToken);

    /// <summary>Builds the body of a priority event of the given type (<c>sos</c>, <c>subject-found</c>, <c>critical-finding</c>, <c>battery-critical</c>, <c>false-alarm-cancel</c>).</summary>
    public PriorityEvent BuildPriorityEvent(string type, string? text, Guid? cancelsEventId, Guid eventId)
    {
        var sample = _movementModel.Current;
        var position = new PriorityPosition { Lat = sample.Position.Lat, Lon = sample.Position.Lon, HorizontalAccuracyM = sample.HorizontalAccuracyM, AltitudeM = sample.AltitudeM };
        var now = _timeProvider.GetUtcNow();
        var battery = BatteryPct;
        return type switch
        {
            "sos" => new PriorityEventSos { EventId = eventId, ParticipationId = ParticipationId, SourceId = SourceId, SourceType = _options.SourceType, DeviceTime = now, Position = position, BatteryPct = battery, Payload = text is null ? null : new SosPayload { Text = text } },
            "subject-found" => new PriorityEventSubjectFound { EventId = eventId, ParticipationId = ParticipationId, SourceId = SourceId, SourceType = _options.SourceType, DeviceTime = now, Position = position, BatteryPct = battery, Payload = text is null ? null : new SubjectFoundPayload { Text = text } },
            "critical-finding" => new PriorityEventCriticalFinding { EventId = eventId, ParticipationId = ParticipationId, SourceId = SourceId, SourceType = _options.SourceType, DeviceTime = now, Position = position, BatteryPct = battery, Payload = text is null ? null : new CriticalFindingPayload { Text = text } },
            "battery-critical" => new PriorityEventBatteryCritical { EventId = eventId, ParticipationId = ParticipationId, SourceId = SourceId, SourceType = _options.SourceType, DeviceTime = now, Position = position, BatteryPct = battery },
            "false-alarm-cancel" => new PriorityEventFalseAlarmCancel
            {
                EventId = eventId,
                ParticipationId = ParticipationId,
                SourceId = SourceId,
                SourceType = _options.SourceType,
                DeviceTime = now,
                Position = position,
                BatteryPct = battery,
                Payload = new FalseAlarmCancelPayload { CancelsEventId = cancelsEventId ?? throw new ArgumentException("A false-alarm cancel names the event it cancels.", nameof(cancelsEventId)) },
            },
            _ => throw new ArgumentOutOfRangeException(nameof(type), type, "Unknown priority event type."),
        };
    }

    /// <summary>Pulls the pending downlink messages (GET /v1/telemetry/downlink) into the inbox; the response also carries the collection mode and config.</summary>
    public async Task<int> PullDownlinkAsync(CancellationToken cancellationToken = default)
    {
        var downlink = await _telemetryClient.PullDownlinkAsync(ParticipationId, Inbox.ThroughSeq, cancellationToken).ConfigureAwait(false);
        var added = Inbox.Accept(downlink.Messages);
        ApplyDownlink(downlink, acceptMessages: false);
        return added;
    }

    /// <summary>Acknowledges delivery up to the contiguous prefix received, and the messages the user acknowledged (POST /v1/telemetry/downlink/ack, ICD-001 section 4.3).</summary>
    public Task AcknowledgeDownlinkAsync(IReadOnlyList<Guid>? userAcknowledgedMessageIds = null, CancellationToken cancellationToken = default) =>
        _telemetryClient.AcknowledgeDownlinkAsync(
            new DownlinkAck { ParticipationId = ParticipationId, ThroughSeq = Inbox.ThroughSeq, UserAcknowledgedMessageIds = userAcknowledgedMessageIds is { Count: > 0 } ? userAcknowledgedMessageIds : null },
            cancellationToken);

    /// <summary>
    /// Samples one position at the current <see cref="TimeProvider"/> UTC timestamp, assigns the next
    /// per-source sequence number (never reused), and appends the report to the local upload buffer.
    /// </summary>
    public LocationReport Sample()
    {
        var now = _timeProvider.GetUtcNow();
        MovementSample sample;
        if (_lastSampleTime is null)
        {
            sample = _movementModel.Current;
        }
        else
        {
            var elapsed = now - _lastSampleTime.Value;
            sample = _movementModel.Advance(elapsed > TimeSpan.Zero ? elapsed : TimeSpan.Zero);
        }

        _lastSampleTime = now;

        var report = new LocationReport
        {
            Seq = _nextSequenceNumber++,
            DeviceTime = now,
            Lat = sample.Position.Lat,
            Lon = sample.Position.Lon,
            HorizontalAccuracyM = sample.HorizontalAccuracyM,
            AltitudeM = sample.AltitudeM,
            AltitudeReference = sample.AltitudeReference,
            VerticalAccuracyM = sample.VerticalAccuracyM,
            SpeedMps = sample.SpeedMps,
            HeadingDeg = sample.HeadingDeg,
            BatteryPct = BatteryPct,
            IsCharging = IsCharging,
            PositionSource = _options.PositionSource,
        };

        _buffer.Add(report);
        return report;
    }

    /// <summary>
    /// Uploads all buffered reports in ascending <c>seq</c> order in batches of at most
    /// <see cref="SimulatedSourceOptions.MaxReportsPerBatch"/> through <see cref="TelemetryClient"/>.
    /// Buffered reports are removed only after a 200 response (ICD-001 section 2.4).
    /// </summary>
    public async Task<IReadOnlyList<BatchResult>> FlushAsync(CancellationToken cancellationToken = default)
    {
        if (_buffer.Count == 0)
        {
            return [];
        }

        var results = new List<BatchResult>();

        while (_buffer.Count > 0)
        {
            var batchSize = _pendingBatchId is not null && _pendingBatchCount > 0 && _pendingBatchCount <= _buffer.Count
                ? _pendingBatchCount
                : Math.Min(_buffer.Count, _options.MaxReportsPerBatch);

            var batchId = _pendingBatchId ?? _random.NextGuid();
            _pendingBatchId = batchId;
            _pendingBatchCount = batchSize;

            var reports = _buffer.GetRange(0, batchSize);
            var batch = new LocationBatch
            {
                BatchId = batchId,
                ParticipationId = _options.ParticipationId,
                SourceId = _options.SourceId,
                SourceType = _options.SourceType,
                PrecisionClass = _options.PrecisionClass,
                ClientInfo = _clientInfo,
                SentAt = _timeProvider.GetUtcNow(),
                Reports = reports,
            };

            var result = await _telemetryClient.UploadLocationBatchAsync(batch, cancellationToken).ConfigureAwait(false);

            // ICD-001 section 2.4: delete batch reports only on 200 and apply downlink immediately.
            _buffer.RemoveRange(0, batchSize);
            _pendingBatchId = null;
            _pendingBatchCount = 0;

            ApplyDownlink(result.Downlink);
            results.Add(result);
        }

        return results;
    }

    /// <summary>
    /// Runs the sampling and upload schedule using the injected <see cref="TimeProvider"/> until cancelled
    /// or until the server downlink sets collection mode to <c>stop</c>.
    /// </summary>
    public Task RunAsync(CancellationToken cancellationToken) =>
        RunInternalAsync(endTime: null, flushOnComplete: false, cancellationToken);

    /// <summary>
    /// Runs the sampling and upload schedule for a bounded <paramref name="duration"/> using the injected
    /// <see cref="TimeProvider"/>.
    /// </summary>
    public Task RunForAsync(
        TimeSpan duration,
        bool flushOnComplete = true,
        CancellationToken cancellationToken = default)
    {
        if (duration < TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(nameof(duration), duration, "Duration must be non-negative.");
        }

        var endTime = _timeProvider.GetUtcNow() + duration;
        return RunInternalAsync(endTime, flushOnComplete, cancellationToken);
    }

    private async Task RunInternalAsync(
        DateTimeOffset? endTime,
        bool flushOnComplete,
        CancellationToken cancellationToken)
    {
        var start = _timeProvider.GetUtcNow();
        var nextSampleAt = start;
        var nextUploadAt = start + UploadInterval;

        while (!cancellationToken.IsCancellationRequested)
        {
            if (string.Equals(CollectionMode, StopCollectionMode, StringComparison.Ordinal))
            {
                break;
            }

            var now = _timeProvider.GetUtcNow();
            if (endTime is not null && now > endTime.Value)
            {
                break;
            }

            if (now >= nextSampleAt)
            {
                Sample();
                nextSampleAt = AdvanceSchedule(nextSampleAt, SamplingInterval, now);
            }

            if (now >= nextUploadAt)
            {
                if (_buffer.Count > 0)
                {
                    await FlushAsync(cancellationToken).ConfigureAwait(false);
                }

                nextUploadAt = AdvanceSchedule(nextUploadAt, UploadInterval, _timeProvider.GetUtcNow());
                if (string.Equals(CollectionMode, StopCollectionMode, StringComparison.Ordinal))
                {
                    break;
                }
            }

            now = _timeProvider.GetUtcNow();
            var nextEventAt = nextSampleAt <= nextUploadAt ? nextSampleAt : nextUploadAt;
            if (endTime is not null && nextEventAt > endTime.Value)
            {
                break;
            }

            var delay = nextEventAt - now;
            if (delay > TimeSpan.Zero)
            {
                await Task.Delay(delay, _timeProvider, cancellationToken).ConfigureAwait(false);
            }
        }

        if (flushOnComplete && _buffer.Count > 0 && !cancellationToken.IsCancellationRequested)
        {
            await FlushAsync(cancellationToken).ConfigureAwait(false);
        }
    }

    private static DateTimeOffset AdvanceSchedule(DateTimeOffset scheduled, TimeSpan interval, DateTimeOffset now)
    {
        var next = scheduled + interval;
        return next <= now ? now + interval : next;
    }

    private void ApplyDownlink(Downlink downlink, bool acceptMessages = true)
    {
        if (acceptMessages)
        {
            Inbox.Accept(downlink.Messages);
        }

        LastDownlink = downlink;
        CollectionMode = downlink.Collection.Mode;

        if (downlink.Config is not { } config || !_options.FollowDownlinkIntervals)
        {
            return;
        }

        if (config.SamplingIntervalSec is > 0)
        {
            SamplingInterval = TimeSpan.FromSeconds(config.SamplingIntervalSec.Value);
        }

        if (config.UploadIntervalSec is > 0)
        {
            UploadInterval = TimeSpan.FromSeconds(config.UploadIntervalSec.Value);
        }
    }
}
