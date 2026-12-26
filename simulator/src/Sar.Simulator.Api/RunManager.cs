using System.Collections.Concurrent;
using System.Security.Cryptography;
using Microsoft.Extensions.Options;
using Sar.Contracts;
using Sar.Simulator.Core;

namespace Sar.Simulator.Api;

/// <summary>
/// Orchestrates simulation runs (S2-14): creates a simulated participation per searcher through the <c>operations</c> API and sets it to
/// scanning, runs the searchers' uploads through <c>telemetry</c> (the scanner contract only, ADR-0011), and checks the participations out
/// when the run stops. Runs live in memory: a restart of the simulator ends them (their participations stay as they are).
/// </summary>
public sealed partial class RunManager(
    OperationsClient operations,
    TelemetryClient telemetry,
    TimeProvider time,
    IOptions<SimulatorOptions> options,
    ILoggerFactory loggers,
    ClientCredentialsTokenProvider tokens) : IAsyncDisposable
{
    private const int CreateParallelism = 8;
    private const int KeptStoppedRuns = 20;
    private static readonly TimeSpan StopTimeout = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan CheckOutTimeout = TimeSpan.FromSeconds(60);

    private readonly Lock _startGate = new();
    private int _starting;
    private readonly ConcurrentDictionary<Guid, SimulationRun> _runs = new();
    private readonly ILogger _logger = loggers.CreateLogger<RunManager>();

    public IReadOnlyList<RunStatus> List() => [.. _runs.Values.Select(r => r.Status()).OrderBy(r => r.StartedAt)];

    public RunStatus Get(Guid runId) => Find(runId).Status();

    /// <summary>Starts a run. The incident must be an Exercise incident: <c>operations</c> refuses to create simulated participations otherwise (FR-513 AC 1).</summary>
    public async Task<RunStatus> StartAsync(StartRunRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        Validate(request);

        var run = new SimulationRun(Guid.NewGuid(), request, time.GetUtcNow());
        lock (_startGate)
        {
            if (_runs.Values.Count(r => r.State != "stopped") + _starting >= options.Value.MaxRuns)
            {
                throw new ControlException(429, ControlReasonCodes.TooManyRuns);
            }

            _starting++;
        }

        // Every participation is registered the moment it exists, so that a failure at any later step can check it out.
        var registered = new ConcurrentDictionary<Guid, long>();
        var created = new ConcurrentBag<SearcherWorker>();
        try
        {
            var area = new CircularSearchArea(new GeoPoint(request.Area.Lat, request.Area.Lon), request.Area.RadiusM);
            using var gate = new SemaphoreSlim(CreateParallelism);
            await Task.WhenAll(Specs(request).Select(async spec =>
            {
                await gate.WaitAsync(cancellationToken).ConfigureAwait(false);
                try
                {
                    created.Add(await CreateSearcherAsync(run, spec, area, registered, cancellationToken).ConfigureAwait(false));
                }
                finally
                {
                    gate.Release();
                }
            })).ConfigureAwait(false);
        }
        catch (Exception error)
        {
            // Nothing runs yet: check out everything that exists, whatever its step, and report the first failure.
            await CheckOutAsync(registered.Select(p => (p.Key, p.Value)).ToList(), CancellationToken.None).ConfigureAwait(false);
            run.Dispose();
            throw Translate(error);
        }
        finally
        {
            lock (_startGate)
            {
                _starting--;
            }
        }

        foreach (var worker in created.OrderBy(w => w.DisplayName, StringComparer.Ordinal))
        {
            run.Add(worker);
        }

        var listener = request.Field is not null && Uri.TryCreate(options.Value.FieldHubUrl, UriKind.Absolute, out var hub)
            ? new FieldHubListener(hub, tokens, run, loggers.CreateLogger<FieldHubListener>())
            : null;
        run.Start(request.Field is { } behaviour ? new FieldResponder(operations, run, behaviour, time, loggers.CreateLogger<FieldResponder>()) : null, listener);
        _runs[run.RunId] = run;
        Evict();
        var total = TotalCount(request);
        LogStarted(run.RunId, request.IncidentId, total);
        return run.Status();
    }

    public RunStatus Pause(Guid runId, Guid participationId)
    {
        var run = Find(runId);
        (run.Worker(participationId) ?? throw new ControlException(404, ControlReasonCodes.SearcherNotFound)).Pause();
        return run.Status();
    }

    public RunStatus Resume(Guid runId, Guid participationId)
    {
        var run = Find(runId);
        (run.Worker(participationId) ?? throw new ControlException(404, ControlReasonCodes.SearcherNotFound)).Resume();
        return run.Status();
    }

    public RunStatus SpeedBurst(Guid runId, Guid participationId, SpeedBurstRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (!double.IsFinite(request.SpeedKmh) || request.SpeedKmh <= 0 || !double.IsFinite(request.DurationSec) || request.DurationSec <= 0)
        {
            throw new ControlException(400, ControlReasonCodes.SchemaInvalid);
        }

        var run = Find(runId);
        var worker = run.Worker(participationId) ?? throw new ControlException(404, ControlReasonCodes.SearcherNotFound);
        worker.InjectSpeedBurst(request.SpeedKmh, TimeSpan.FromSeconds(request.DurationSec));
        return run.Status();
    }

    public RunStatus Jump(Guid runId, Guid participationId, JumpRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (!double.IsFinite(request.DistanceM) || request.DistanceM <= 0)
        {
            throw new ControlException(400, ControlReasonCodes.SchemaInvalid);
        }

        var run = Find(runId);
        var worker = run.Worker(participationId) ?? throw new ControlException(404, ControlReasonCodes.SearcherNotFound);
        worker.InjectJump(request.DistanceM);
        return run.Status();
    }

    public RunStatus DegradeAccuracy(Guid runId, Guid participationId, DegradeAccuracyRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (!double.IsFinite(request.AccuracyM) || request.AccuracyM <= 0 || !double.IsFinite(request.DurationSec) || request.DurationSec <= 0)
        {
            throw new ControlException(400, ControlReasonCodes.SchemaInvalid);
        }

        var run = Find(runId);
        var worker = run.Worker(participationId) ?? throw new ControlException(404, ControlReasonCodes.SearcherNotFound);
        worker.InjectDegradeAccuracy(request.AccuracyM, TimeSpan.FromSeconds(request.DurationSec));
        return run.Status();
    }

    /// <summary>
    /// Sets a searcher's participation state in <c>operations</c> to <c>paused</c> or <c>scanning</c> (S3-10, ICD-004 section 1.4).
    /// Retries once at the current version on a <c>409</c> version conflict.
    /// </summary>
    public async Task<RunStatus> SetParticipationStateAsync(Guid runId, Guid participationId, string targetState, CancellationToken cancellationToken)
    {
        if (targetState is not ("paused" or "scanning"))
        {
            throw new ControlException(400, ControlReasonCodes.SchemaInvalid);
        }

        var run = Find(runId);
        var worker = run.Worker(participationId) ?? throw new ControlException(404, ControlReasonCodes.SearcherNotFound);
        var version = worker.Version;

        for (var attempt = 0; ; attempt++)
        {
            try
            {
                var updated = await operations.ChangeParticipationStateAsync(
                    participationId,
                    new ChangeParticipationStateRequest { TargetState = targetState, ExpectedVersion = version },
                    cancellationToken).ConfigureAwait(false);
                worker.UpdateParticipation(updated.State, updated.Version);
                return run.Status();
            }
            catch (SarApiException error) when (error.Status == System.Net.HttpStatusCode.Conflict && attempt == 0 && CurrentVersion(error) is { } current)
            {
                version = current;
            }
            catch (Exception error)
            {
                throw Translate(error);
            }
        }
    }

    /// <summary>
    /// Stops the uploads of every searcher, then checks out the participations (FR-513). Stopping a stopped run changes nothing, unless
    /// some participations could not be checked out: then stopping again tries those again.
    /// </summary>
    public async Task<RunStatus> StopAsync(Guid runId, CancellationToken cancellationToken)
    {
        var run = Find(runId);
        if (run.TryBeginStop() is not { } pending)
        {
            return run.Status();
        }

        // The check-out does not depend on the caller staying connected: a half-stopped run would keep its participations scanning.
        var reasons = pending.ToDictionary(w => w.ParticipationId, _ => ControlReasonCodes.DependencyUnavailable);
        try
        {
            await run.StopWorkersAsync(StopTimeout).ConfigureAwait(false);
            using var bound = new CancellationTokenSource(CheckOutTimeout);
            var failures = await CheckOutAsync([.. pending.Select(w => (w.ParticipationId, w.Version))], bound.Token).ConfigureAwait(false);
            reasons = failures.ToDictionary(f => f.Id, f => f.Reason);
        }
        finally
        {
            run.Finish([.. pending.Where(w => reasons.ContainsKey(w.ParticipationId))], reasons);
        }

        LogStopped(runId, reasons.Count);
        cancellationToken.ThrowIfCancellationRequested();
        return run.Status();
    }

    /// <summary>At shutdown the searchers stop uploading; the participations stay as they are (runs are not persisted).</summary>
    public async ValueTask DisposeAsync()
    {
        foreach (var run in _runs.Values)
        {
            await run.StopWorkersAsync(TimeSpan.FromSeconds(2)).ConfigureAwait(false);
            run.Dispose();
        }
    }

    /// <summary>The control API keeps the last stopped runs for inspection and forgets older ones.</summary>
    private void Evict()
    {
        foreach (var old in _runs.Values.Where(r => r.State == "stopped").OrderByDescending(r => r.Status().StartedAt).Skip(KeptStoppedRuns))
        {
            _runs.TryRemove(old.RunId, out _);
        }
    }

    private SimulationRun Find(Guid runId) =>
        _runs.TryGetValue(runId, out var run) ? run : throw new ControlException(404, ControlReasonCodes.RunNotFound);

    private static int TotalCount(StartRunRequest request) =>
        request.Personas is { Count: > 0 } personas ? (int)Math.Min(int.MaxValue, personas.Sum(p => (long)Math.Max(p.Count, 0))) : request.Count;

    /// <summary>The searchers of a run, in index order: the personas expanded, or <c>Count</c> trained searchers.</summary>
    private static IEnumerable<SearcherSpec> Specs(StartRunRequest request)
    {
        if (request.Personas is not { Count: > 0 } personas)
        {
            return Enumerable.Range(1, request.Count).Select(i => new SearcherSpec(i, "trained", [], null, null, null));
        }

        var index = 0;
        return [.. personas.SelectMany(p => Enumerable.Range(0, p.Count).Select(_ => new SearcherSpec(++index, p.TrustLevel, p.Qualifications ?? [], p.Name, p.BatteryPctAtJoin, p.Appointments)))];
    }

    /// <summary>
    /// The source of a searcher in one run. Telemetry stores a report once per <c>(sourceId, seq)</c>, so a persona that runs again must
    /// not reuse its source id. <c>sourceId</c> is at most 64 characters (ICD-001).
    /// </summary>
    private static string SourceIdOf(string name, Guid runId)
    {
        var suffix = $"-{runId.ToString("N")[..8]}";
        return name.Length + suffix.Length <= 64 ? name + suffix : name[..(64 - suffix.Length)] + suffix;
    }

    private sealed record SearcherSpec(int Index, string TrustLevel, IReadOnlyList<string> Qualifications, string? Name, double? BatteryPctAtJoin, IReadOnlyList<string>? Appointments);

    private async Task<SearcherWorker> CreateSearcherAsync(SimulationRun run, SearcherSpec spec, CircularSearchArea area, ConcurrentDictionary<Guid, long> registered, CancellationToken cancellationToken)
    {
        var index = spec.Index;
        var name = $"{spec.Name ?? $"sim-{run.RunId.ToString("N")[..8]}"}-{index:000}";
        var participation = await operations.CreateSimulatedParticipationAsync(
            run.Request.IncidentId,
            new CreateSimulatedParticipationRequest { DisplayName = name, RequestId = RequestId(run.RunId, index), TrustLevel = spec.TrustLevel, Qualifications = spec.Qualifications, BatteryPctAtJoin = spec.BatteryPctAtJoin, Appointments = spec.Appointments },
            cancellationToken).ConfigureAwait(false);
        registered[participation.ParticipationId] = participation.Version; // from now on a failure checks it out
        var scanning = participation;
        if (participation.State == "joined")
        {
            scanning = await operations.ChangeParticipationStateAsync(
                participation.ParticipationId,
                new ChangeParticipationStateRequest { TargetState = "scanning", ExpectedVersion = participation.Version },
                cancellationToken).ConfigureAwait(false);
            registered[participation.ParticipationId] = scanning.Version;
        }

        // Three random streams per searcher: the track and the retry jitter follow the seed of the request, so the same seed and area give
        // the same tracks with or without failures (NFR-1105). The batch ids also depend on the run: a batch id may be used by one
        // participation only (telemetry answers 409 batch.id-conflict), so two runs with the same seed must not share ids.
        var seed = unchecked(run.Request.Seed + (index * 7919L));
        var batchIdSeed = unchecked(BitConverter.ToInt64(run.RunId.ToByteArray(), 0) ^ BitConverter.ToInt64(run.RunId.ToByteArray(), 8) ^ (index * 104729L));
        var movementRandom = new SeededRandomSource(seed);
        IMovementModel baseMovement = string.Equals(run.Request.Model, MovementModels.RandomWalk, StringComparison.Ordinal)
            ? new RandomWalkMovementModel(area, movementRandom)
            : new LaneSweepMovementModel(
                area,
                movementRandom,
                new LaneSweepOptions
                {
                    SearcherIndex = index - 1,
                    SearcherCount = TotalCount(run.Request),
                    LaneSpacingMeters = run.Request.LaneSpacingM,
                });
        var taskSweep = new TaskSweepMovementModel(baseMovement, new SeededRandomSource(unchecked(seed ^ 0x5DEECE66DL)), run.Request.LaneSpacingM);
        var injections = new ScenarioInjectionMovementModel(taskSweep);
        var source = new SimulatedLocationSource(
            new SimulatedSourceOptions
            {
                ParticipationId = participation.ParticipationId,
                SourceId = SourceIdOf(name, run.RunId),
                SamplingInterval = TimeSpan.FromSeconds(run.Request.SamplingIntervalSec),
                UploadInterval = TimeSpan.FromSeconds(run.Request.UploadIntervalSec),
                FollowDownlinkIntervals = false,
                BatteryPct = spec.BatteryPctAtJoin,
            },
            injections,
            telemetry,
            new SeededRandomSource(batchIdSeed),
            time);
        var worker = new SearcherWorker(
            source,
            injections,
            name,
            time,
            new SeededRandomSource(unchecked(seed ^ 0x2545F4914F6CDD1DL)),
            loggers.CreateLogger<SearcherWorker>(),
            TimeSpan.FromSeconds(options.Value.CollectionStartGraceSec),
            taskSweep,
            index);
        worker.UpdateParticipation(scanning.State, scanning.Version);
        return worker;
    }

    /// <summary>
    /// Checks the participations out; returns those that could not be (each is tried again at its current version after a <c>409</c>).
    /// A timeout or a cancellation counts as a failure of that participation, so the run can be stopped again.
    /// </summary>
    private async Task<IReadOnlyList<(Guid Id, string Reason)>> CheckOutAsync(IReadOnlyList<(Guid Id, long Version)> participations, CancellationToken cancellationToken)
    {
        var failures = new ConcurrentBag<(Guid, string)>();
        using var gate = new SemaphoreSlim(CreateParallelism);
        await Task.WhenAll(participations.Select(async participation =>
        {
            try
            {
                await gate.WaitAsync(cancellationToken).ConfigureAwait(false);
                try
                {
                    await CheckOutOneAsync(participation.Id, participation.Version, cancellationToken).ConfigureAwait(false);
                }
                finally
                {
                    gate.Release();
                }
            }
            catch (SarApiException error)
            {
                failures.Add((participation.Id, error.ReasonCode ?? $"http.{(int)error.Status}"));
            }
            catch (Exception error) when (error is HttpRequestException or OperationCanceledException)
            {
                failures.Add((participation.Id, ControlReasonCodes.DependencyUnavailable));
            }
        })).ConfigureAwait(false);
        return [.. failures];
    }

    private async Task CheckOutOneAsync(Guid participationId, long version, CancellationToken cancellationToken)
    {
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                await operations.ChangeParticipationStateAsync(
                    participationId,
                    new ChangeParticipationStateRequest { TargetState = "checked-out", ExpectedVersion = version },
                    cancellationToken).ConfigureAwait(false);
                return;
            }
            catch (SarApiException error) when (error.Status == System.Net.HttpStatusCode.Conflict && attempt == 0 && CurrentVersion(error) is { } current)
            {
                version = current; // something else changed the participation: check it out at its current version
            }
            catch (SarApiException error) when (error.ReasonCode is "state.transition-not-allowed" or "participation.transition-not-allowed")
            {
                return; // already checked out
            }
        }
    }

    private static long? CurrentVersion(SarApiException error) =>
        error.Problem?.Data is { ValueKind: System.Text.Json.JsonValueKind.Object } data && data.TryGetProperty("currentVersion", out var v) && v.TryGetInt64(out var n) ? n : null;

    private void Validate(StartRunRequest request)
    {
        var total = TotalCount(request);
        if (request.IncidentId == Guid.Empty
            || total < 1
            || (request.Personas is { } personas && personas.Any(p => p.Count < 1 || (p.Name?.Length ?? 0) > 40 || (p.Qualifications?.Count ?? 0) > 20 || !(p.BatteryPctAtJoin is null or (>= 0 and <= 100)) || (p.Appointments?.Count ?? 0) > 10 || p.TrustLevel is not ("casual" or "trained" or "tl-qualified")))
            || (request.Field is { } behaviour && (!(behaviour.AnswerDelaySec >= 0) || !(behaviour.AcceptInvitationProbability is >= 0 and <= 1) || !(behaviour.AcceptAssignmentProbability is >= 0 and <= 1) || !(behaviour.ReportAfterSec is null or >= 0) || !(behaviour.OutcomeCompletedWeight >= 0 && behaviour.OutcomePartialWeight >= 0 && behaviour.OutcomeNotCompletedWeight >= 0) || behaviour.CheckOuts?.Any(c => c.Searcher < 1 || c.AfterSec < 0) == true || !StepsAreValid(behaviour, total)))
            || request.Area is null
            || !double.IsFinite(request.Area.Lat) || request.Area.Lat is < -90 or > 90
            || !double.IsFinite(request.Area.Lon) || request.Area.Lon is < -180 or > 180
            || !double.IsFinite(request.Area.RadiusM) || request.Area.RadiusM <= 0
            || request.Model is not (MovementModels.LaneSweep or MovementModels.RandomWalk)
            || !double.IsFinite(request.LaneSpacingM) || request.LaneSpacingM <= 0
            || !double.IsFinite(request.SamplingIntervalSec) || request.SamplingIntervalSec <= 0
            || !double.IsFinite(request.UploadIntervalSec) || request.UploadIntervalSec <= 0)
        {
            throw new ControlException(400, ControlReasonCodes.SchemaInvalid);
        }

        if (total > options.Value.MaxSearchersPerRun)
        {
            throw new ControlException(422, ControlReasonCodes.TooManySearchers);
        }
    }

    /// <summary>True when every field step is well formed; false for: unknown action, a searcher outside the run, a bad number, or a cancel that does not name an earlier priority-event step (S7-10).</summary>
    private static bool StepsAreValid(FieldBehaviourRequest behaviour, int total)
    {
        if (!(behaviour.AckDelaySec is >= 0 and <= 86400) || !(behaviour.NoAckProbability is >= 0 and <= 1) || !(behaviour.DownlinkPullIntervalSec is >= 0 and <= 86400))
        {
            return false;
        }

        var steps = behaviour.Steps ?? [];
        for (var i = 0; i < steps.Count; i++)
        {
            var step = steps[i];
            var valid = FieldActions.All.Contains(step.Action)
                && step.Searcher >= 1 && step.Searcher <= total
                && double.IsFinite(step.AfterSec) && step.AfterSec is >= 0 and <= 604800 && (step.Text?.Length ?? 0) <= 500
                && (step.DurationSec is null || (double.IsFinite(step.DurationSec.Value) && step.DurationSec.Value is > 0 and <= 604800))
                && (step.Action != FieldActions.BatteryDrain || (step.FromPct is >= 0 and <= 100 && step.ToPct is >= 0 and <= 100 && step.DurationSec is not null && double.IsFinite(step.CriticalPct) && step.CriticalPct is >= 0 and <= 100))
                && (step.Action != FieldActions.FalseAlarmCancel || (step.CancelsStep is { } c && c >= 1 && c <= i && steps[c - 1].Searcher == step.Searcher && steps[c - 1].Action is FieldActions.Sos or FieldActions.SubjectFound or FieldActions.CriticalFinding));
            if (!valid)
            {
                return false;
            }
        }

        return true;
    }

    /// <summary>A refused call of <c>operations</c> keeps its status and reason code (for example <c>422 incident.not-exercise</c>).</summary>
    private static Exception Translate(Exception error) => error switch
    {
        SarApiException api => new ControlException((int)api.Status, api.ReasonCode ?? "dependency.error"),
        HttpRequestException or TaskCanceledException => new ControlException(503, ControlReasonCodes.DependencyUnavailable),
        _ => error,
    };

    /// <summary>The idempotency key of a participation of a run: repeating the creation returns the same participation.</summary>
    private static Guid RequestId(Guid runId, int index)
    {
        Span<byte> input = stackalloc byte[20];
        runId.TryWriteBytes(input);
        BitConverter.TryWriteBytes(input[16..], index);
        return new Guid(SHA256.HashData(input)[..16]);
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Run {RunId} started in incident {IncidentId} with {Count} searchers")]
    private partial void LogStarted(Guid runId, Guid incidentId, int count);

    [LoggerMessage(Level = LogLevel.Information, Message = "Run {RunId} stopped; {Failures} participations could not be checked out")]
    private partial void LogStopped(Guid runId, int failures);
}

internal sealed class SimulationRun(Guid runId, StartRunRequest request, DateTimeOffset startedAt) : IDisposable
{
    private readonly Lock _gate = new();
    private readonly List<SearcherWorker> _workers = [];
    private readonly CancellationTokenSource _cts = new();
    private Task[] _tasks = [];
    private List<SearcherWorker> _unchecked = [];
    private Dictionary<Guid, string> _reasons = [];
    private string _state = "running";

    public Guid RunId { get; } = runId;

    public StartRunRequest Request { get; } = request;

    public string State
    {
        get
        {
            lock (_gate)
            {
                return _state;
            }
        }
    }

    public IReadOnlyList<SearcherWorker> Workers => _workers;

    public void Add(SearcherWorker worker) => _workers.Add(worker);

    public SearcherWorker? Worker(Guid participationId) => _workers.FirstOrDefault(w => w.ParticipationId == participationId);

    public void Start(FieldResponder? responder = null, FieldHubListener? listener = null) =>
        _tasks = [.. _workers.Select(w => Task.Run(() => w.RunAsync(_cts.Token))), .. responder is null ? [] : new[] { Task.Run(() => responder.RunAsync(_cts.Token)) }, .. listener is null ? [] : new[] { Task.Run(() => listener.RunAsync(_cts.Token)) }];

    /// <summary>
    /// Begins a stop and returns the searchers to check out: all of them for a running run, those that failed for a run that stopped with
    /// failures. Null when there is nothing to do (stopping, or stopped cleanly).
    /// </summary>
    public IReadOnlyList<SearcherWorker>? TryBeginStop()
    {
        lock (_gate)
        {
            if (_state == "running")
            {
                _state = "stopping";
                return [.. _workers];
            }

            if (_state == "stopped" && _unchecked.Count > 0)
            {
                _state = "stopping";
                return [.. _unchecked];
            }

            return null;
        }
    }

    public async Task StopWorkersAsync(TimeSpan timeout)
    {
        if (_cts.IsCancellationRequested)
        {
            return;
        }

        await _cts.CancelAsync().ConfigureAwait(false);
        try
        {
            await Task.WhenAll(_tasks).WaitAsync(timeout).ConfigureAwait(false);
        }
        catch (TimeoutException)
        {
            // a worker stuck in a request: the participations are checked out all the same
        }

        foreach (var worker in _workers)
        {
            worker.Stop();
        }
    }

    public void Finish(IReadOnlyList<SearcherWorker> failed, IReadOnlyDictionary<Guid, string> reasons)
    {
        lock (_gate)
        {
            _unchecked = [.. failed];
            _reasons = failed.ToDictionary(w => w.ParticipationId, w => reasons[w.ParticipationId]);
            _state = "stopped";
        }
    }

    public void Dispose() => _cts.Dispose();

    public RunStatus Status()
    {
        string state;
        IReadOnlyList<string>? failures;
        lock (_gate)
        {
            state = _state;
            failures = _reasons.Count > 0 ? [.. _reasons.Values.Distinct(StringComparer.Ordinal)] : null;
        }

        return new RunStatus
        {
            RunId = RunId,
            IncidentId = Request.IncidentId,
            State = state,
            Seed = Request.Seed,
            StartedAt = startedAt,
            Searchers = [.. _workers.Select(w => w.Status())],
            CheckOutFailures = failures,
        };
    }
}
