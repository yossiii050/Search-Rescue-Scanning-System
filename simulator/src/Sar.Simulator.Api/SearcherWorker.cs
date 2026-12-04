using Microsoft.Extensions.Logging;
using Sar.Contracts;
using Sar.Simulator.Core;

namespace Sar.Simulator.Api;

/// <summary>
/// One simulated searcher: samples at its interval, uploads through <see cref="SimulatedLocationSource"/> (the scanner interface), and
/// reacts to the errors of ICD-001 section 2.6. A pause holds the uploads back only: sampling goes on, the reports stay buffered in order,
/// and a resume uploads them at once. Retries use exponential backoff with jitter and never drop a buffered report.
/// </summary>
internal sealed partial class SearcherWorker
{
    internal static readonly TimeSpan MaxBackoff = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan InitialBackoff = TimeSpan.FromSeconds(1);
    private static readonly TimeSpan PollInterval = TimeSpan.FromMilliseconds(250);

    private readonly SimulatedLocationSource _source;
    private readonly ScenarioInjectionMovementModel _injections;
    private readonly TaskSweepMovementModel? _taskSweep;
    private Guid? _taskId;
    private readonly TimeProvider _time;
    private readonly IRandomSource _random;
    private readonly ILogger _logger;
    private readonly TimeSpan _startGrace;
    private DateTimeOffset _startedAt;
    private readonly Lock _stateGate = new();
    private volatile bool _paused;
    private string _state = SearcherStates.Running;
    private string _participationState = "scanning";
    private long _version;
    private long _uploaded;
    private volatile int _failures;
    private volatile string? _lastReasonCode;
    private TimeSpan _backoff;
    private DateTimeOffset _retryAt;

    public SearcherWorker(
        SimulatedLocationSource source,
        ScenarioInjectionMovementModel injections,
        string displayName,
        TimeProvider time,
        IRandomSource random,
        ILogger logger,
        TimeSpan startGrace,
        TaskSweepMovementModel? taskSweep = null,
        int index = 0)
    {
        Index = index;
        _taskSweep = taskSweep;
        _startGrace = startGrace;
        _source = source;
        _injections = injections;
        DisplayName = displayName;
        _time = time;
        _random = random;
        _logger = logger;
    }

    /// <summary>The searcher's index in the run, from 1 (creation is parallel, so the order of creation is not the index).</summary>
    public int Index { get; }

    /// <summary>The scanner-interface source of this searcher: priority events, downlink and battery go through it (ADR-0011).</summary>
    internal SimulatedLocationSource Source => _source;

    public Guid ParticipationId => _source.ParticipationId;

    public string DisplayName { get; }

    /// <summary>The participation version after the last state change made by the run (optimistic concurrency, ADR-0015).</summary>
    public long Version
    {
        get { lock (_stateGate) { return _version; } }
        set { lock (_stateGate) { _version = value; } }
    }

    public string ParticipationState
    {
        get { lock (_stateGate) { return _participationState; } }
    }

    public void UpdateParticipation(string state, long version)
    {
        lock (_stateGate)
        {
            _participationState = state;
            _version = version;
        }
    }

    public void InjectSpeedBurst(double speedKmh, TimeSpan duration) =>
        _injections.InjectSpeedBurst(speedKmh, duration);

    public void InjectJump(double distanceMeters) =>
        _injections.InjectJump(distanceMeters);

    public void InjectDegradeAccuracy(double accuracyMeters, TimeSpan duration) =>
        _injections.InjectDegradeAccuracy(accuracyMeters, duration);

    /// <summary>The task whose area the searcher sweeps, or null (S6-09).</summary>
    public Guid? TaskId
    {
        get { lock (_stateGate) { return _taskId; } }
    }

    /// <summary>Sweeps the area of a task (a polygon, WGS 84), or goes back to the run's own movement with <see langword="null"/>.</summary>
    public void SetTask(Guid? taskId, IReadOnlyList<GeoPoint>? polygon)
    {
        lock (_stateGate)
        {
            // A re-tasked area (FR-410) or a polygon that arrives later is applied too; the same task and the same area change nothing.
            if (_taskId == taskId && SameArea(_area, polygon))
            {
                return;
            }

            _taskId = taskId;
            _area = polygon is null ? null : [.. polygon];
        }

        _taskSweep?.SetTaskArea(polygon);
    }

    private IReadOnlyList<GeoPoint>? _area;

    private static bool SameArea(IReadOnlyList<GeoPoint>? a, IReadOnlyList<GeoPoint>? b) =>
        a is null ? b is null : b is not null && a.Count == b.Count && a.SequenceEqual(b);

    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, int> _downlinkCounts = new(StringComparer.Ordinal);

    /// <summary>Counts a downlink message by type (S7-10 observability: the alert copies a Team Leader's phone would log).</summary>
    public void CountDownlink(string type) => _downlinkCounts.AddOrUpdate(type, 1, (_, n) => n + 1);

    public IReadOnlyDictionary<string, int> DownlinkCounts => new Dictionary<string, int>(_downlinkCounts);

    public bool IsPaused => _paused;

    public void Pause()
    {
        lock (_stateGate)
        {
            if (_state == SearcherStates.Running)
            {
                _paused = true;
                _state = SearcherStates.Paused;
            }
        }
    }

    public void Resume()
    {
        lock (_stateGate)
        {
            if (_state == SearcherStates.Paused)
            {
                _paused = false;
                _state = SearcherStates.Running;
            }
        }
    }

    /// <summary>The run was stopped: the searcher ends (unless it already ended).</summary>
    public void Stop() => End(SearcherStates.Stopped);

    /// <summary>Ends the searcher with a final state, unless it already ended.</summary>
    private void End(string state)
    {
        lock (_stateGate)
        {
            if (_state is SearcherStates.Running or SearcherStates.Paused)
            {
                _state = state;
                _paused = false;
            }
        }
    }

    private string State
    {
        get
        {
            lock (_stateGate)
            {
                return _state;
            }
        }
    }

    public SearcherStatus Status() => new()
    {
        ParticipationId = ParticipationId,
        DisplayName = DisplayName,
        SourceId = _source.SourceId,
        State = State,
        ParticipationState = ParticipationState,
        BufferedReports = _source.BufferedReportCount,
        NextSeq = _source.NextSequenceNumber,
        Uploaded = Interlocked.Read(ref _uploaded),
        LastReasonCode = _lastReasonCode,
        ConsecutiveFailures = _failures,
        Downlink = DownlinkCounts,
    };

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var start = _time.GetUtcNow();
        _startedAt = start;
        var nextSample = start;
        // The first uploads of 50 searchers do not leave together.
        var nextUpload = start + (_source.UploadInterval * _random.NextDouble());

        try
        {
            while (!cancellationToken.IsCancellationRequested && State is SearcherStates.Running or SearcherStates.Paused)
            {
                var now = _time.GetUtcNow();
                if (now >= nextSample)
                {
                    if (string.Equals(ParticipationState, "scanning", StringComparison.Ordinal))
                    {
                        _source.Sample(); // only a scanning participation collects locations (FR-503, FR-515)
                    }

                    nextSample = now + _source.SamplingInterval;
                }

                if (now >= nextUpload && !_paused && _source.BufferedReportCount > 0)
                {
                    var delay = await UploadAsync(cancellationToken).ConfigureAwait(false);
                    nextUpload = _time.GetUtcNow() + (delay ?? _source.UploadInterval);
                }
                else if (now >= nextUpload && _source.BufferedReportCount == 0)
                {
                    nextUpload = now + _source.UploadInterval;
                }
                else if (_paused)
                {
                    nextUpload = _retryAt > now ? _retryAt : now; // a resume uploads at once, but not before the backoff of an earlier failure ends
                }

                var wait = (nextSample < nextUpload ? nextSample : nextUpload) - _time.GetUtcNow();
                await Task.Delay(wait > PollInterval ? PollInterval : wait > TimeSpan.Zero ? wait : TimeSpan.Zero, _time, cancellationToken).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // the run was stopped
        }
    }

    /// <summary>Uploads the buffer. Returns the delay before the next attempt after a failure, or null after a success.</summary>
    private async Task<TimeSpan?> UploadAsync(CancellationToken cancellationToken)
    {
        try
        {
            var results = await _source.FlushAsync(cancellationToken).ConfigureAwait(false);
            Interlocked.Add(ref _uploaded, results.Sum(r => (long)r.AcceptedCount));
            _failures = 0;
            _backoff = TimeSpan.Zero;
            _lastReasonCode = null;
            if (string.Equals(_source.CollectionMode, "stop", StringComparison.Ordinal))
            {
                if (string.Equals(ParticipationState, "paused", StringComparison.Ordinal))
                {
                    // The participation is temporarily Paused in operations (FR-515 AC 1): stay alive so setting it back to Scanning resumes.
                    return null;
                }

                if (Interlocked.Read(ref _uploaded) == 0 && _time.GetUtcNow() - _startedAt < _startGrace)
                {
                    // Telemetry has not learned that the participation is scanning yet (OQ-019): its window is still closed. The reports of
                    // this batch were not stored; the searcher goes on and tries again.
                    _lastReasonCode = "collection.pending";
                    LogPending(ParticipationId);
                    return InitialBackoff;
                }

                End(SearcherStates.Stopped); // the server tells the source to stop collecting (FR-515)
            }

            return null;
        }
        catch (SarApiException error)
        {
            _failures++;
            _lastReasonCode = error.ReasonCode ?? $"http.{(int)error.Status}";
            switch ((int)error.Status)
            {
                case 403:
                    LogStopped(ParticipationId, _lastReasonCode);
                    End(SearcherStates.Stopped); // ICD-001 section 2.6: stop collection for that participation
                    return null;
                case 401 or 404 or 408 or 429 or >= 500:
                    // Retry later and keep the batch: 401 (token), 404 (the participation event has not reached telemetry yet,
                    // OQ-019), 429 (Retry-After is not exposed by the generated client: the backoff applies), 5xx.
                    return NextBackoff();
                default:
                    // 400, 413 and any other 4xx: do not retry unchanged. (ICD-001 section 2.6 says to split a 413; the simulator's batches are small.)
                    LogFailed(ParticipationId, _lastReasonCode);
                    End(SearcherStates.Failed);
                    return null;
            }
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException or TimeoutException && !cancellationToken.IsCancellationRequested)
        {
            _failures++;
            _lastReasonCode = "network.unavailable";
            LogRetry(error, ParticipationId, _failures);
            return NextBackoff();
        }
    }

    /// <summary>Exponential backoff from 1 s, doubling, capped at 30 s, with plus or minus 20 % jitter (NFR-304, ICD-001 section 2.6).</summary>
    private TimeSpan NextBackoff()
    {
        _backoff = _backoff == TimeSpan.Zero ? InitialBackoff : TimeSpan.FromTicks(Math.Min(_backoff.Ticks * 2, MaxBackoff.Ticks));
        var delay = _backoff * _random.NextDouble(0.8, 1.2);
        _retryAt = _time.GetUtcNow() + delay;
        return delay;
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Searcher {ParticipationId} was told to stop before telemetry knew it is scanning; trying again")]
    private partial void LogPending(Guid participationId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Searcher {ParticipationId} stops collecting: {ReasonCode}")]
    private partial void LogStopped(Guid participationId, string reasonCode);

    [LoggerMessage(Level = LogLevel.Error, Message = "Searcher {ParticipationId} failed with a non-retryable error: {ReasonCode}")]
    private partial void LogFailed(Guid participationId, string reasonCode);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Searcher {ParticipationId} upload failed ({Failures}); the batch stays buffered")]
    private partial void LogRetry(Exception error, Guid participationId, int failures);
}
