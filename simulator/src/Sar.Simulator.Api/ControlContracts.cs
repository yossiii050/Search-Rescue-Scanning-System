using System.Text.Json.Serialization;

namespace Sar.Simulator.Api;

public static class MovementModels
{
    public const string LaneSweep = "lane-sweep";
    public const string RandomWalk = "random-walk";
}

/// <summary>Body of <c>POST /v1/simulator/runs</c>. The control API is internal to the demo tooling (docs/icd/README.md); see the simulator README.</summary>
public sealed record StartRunRequest
{
    public required Guid IncidentId { get; init; }

    /// <summary>Number of simulated searchers (1 to the configured maximum); with <see cref="Personas"/> the total of the personas is used.</summary>
    public int Count { get; init; }

    /// <summary>Searchers by persona (S6-09: trust level and qualifications). Absent: <see cref="Count"/> trained searchers.</summary>
    public IReadOnlyList<PersonaRequest>? Personas { get; init; }

    /// <summary>How the simulated field answers invitations and assignments and reports outcomes (S6-09, ADR-0024 rule 15). Absent: it does not answer.</summary>
    public FieldBehaviourRequest? Field { get; init; }

    /// <summary>Seed of the deterministic run (NFR-1105): the same seed and area give the same tracks.</summary>
    public long Seed { get; init; }

    public required RunArea Area { get; init; }

    /// <summary>Movement model: <c>lane-sweep</c> (default, S3-10) or <c>random-walk</c>.</summary>
    public string Model { get; init; } = MovementModels.LaneSweep;

    /// <summary>Lane spacing in meters for <c>lane-sweep</c> (default: 20 m incident sweep width).</summary>
    public double LaneSpacingM { get; init; } = 20;

    public double SamplingIntervalSec { get; init; } = 2;

    public double UploadIntervalSec { get; init; } = 5;
}

/// <summary>A group of simulated searchers with the same trust level and qualifications (S6-09, FR-305, FR-308).</summary>
public sealed record PersonaRequest
{
    /// <summary>Name prefix; the searcher index is appended. Default: the run's prefix.</summary>
    public string? Name { get; init; }

    /// <summary><c>casual</c>, <c>trained</c> (default), or <c>tl-qualified</c>.</summary>
    public string TrustLevel { get; init; } = "trained";

    public IReadOnlyList<string>? Qualifications { get; init; }

    public int Count { get; init; } = 1;
}

/// <summary>Behaviour of the simulated field (S6-09): decisions are deterministic functions of <see cref="StartRunRequest.Seed"/> and the id answered (NFR-1105).</summary>
public sealed record FieldBehaviourRequest
{
    /// <summary>Probability that a team invitation is accepted (default 1).</summary>
    public double AcceptInvitationProbability { get; init; } = 1;

    /// <summary>Probability that an offered assignment is accepted (default 1).</summary>
    public double AcceptAssignmentProbability { get; init; } = 1;

    /// <summary>Seconds after an invitation or assignment before it is answered (default 2).</summary>
    public double AnswerDelaySec { get; init; } = 2;

    /// <summary>Seconds after the acceptance before the outcome is reported; absent: no outcome is reported.</summary>
    public double? ReportAfterSec { get; init; }

    public double OutcomeCompletedWeight { get; init; } = 1;

    public double OutcomePartialWeight { get; init; }

    public double OutcomeNotCompletedWeight { get; init; }

    /// <summary>Start scanning when a participation becomes <c>joined</c> (default true).</summary>
    public bool AutoScan { get; init; } = true;

    /// <summary>Check-outs during a task (FR-411 scenario): a searcher leaves after the given seconds, optionally only while it works on a task.</summary>
    public IReadOnlyList<CheckOutRequest>? CheckOuts { get; init; }
}

/// <summary>A scheduled check-out of one simulated searcher (S6-09, FR-411).</summary>
public sealed record CheckOutRequest
{
    /// <summary>The searcher's index in the run, from 1.</summary>
    public required int Searcher { get; init; }

    public required double AfterSec { get; init; }

    /// <summary>Check out only while the searcher works on a task (default true).</summary>
    public bool OnlyWhileOnTask { get; init; } = true;
}

/// <summary>Circular search area of a run (WGS 84).</summary>
public sealed record RunArea
{
    public required double Lat { get; init; }

    public required double Lon { get; init; }

    public required double RadiusM { get; init; }
}

/// <summary>Body of <c>POST /v1/simulator/runs/{runId}/searchers/{participationId}/speed-burst</c> (S3-10).</summary>
public sealed record SpeedBurstRequest
{
    public required double SpeedKmh { get; init; }

    public required double DurationSec { get; init; }
}

/// <summary>Body of <c>POST /v1/simulator/runs/{runId}/searchers/{participationId}/jump</c> (S3-10).</summary>
public sealed record JumpRequest
{
    public required double DistanceM { get; init; }
}

/// <summary>Body of <c>POST /v1/simulator/runs/{runId}/searchers/{participationId}/degrade-accuracy</c> (S3-10).</summary>
public sealed record DegradeAccuracyRequest
{
    public required double AccuracyM { get; init; }

    public required double DurationSec { get; init; }
}

/// <summary>Body of <c>POST /v1/simulator/runs/{runId}/searchers/{participationId}/state</c> (S3-10).</summary>
public sealed record SetSearcherStateRequest
{
    /// <summary>Target participation state in <c>operations</c>: <c>paused</c> or <c>scanning</c>.</summary>
    public string? TargetState { get; init; }

    /// <summary>Alias for <see cref="TargetState"/> when callers send <c>{ "state": "paused" }</c>.</summary>
    public string? State { get; init; }

    [JsonIgnore]
    public string? EffectiveState => !string.IsNullOrWhiteSpace(TargetState) ? TargetState : State;
}

public static class SearcherStates
{
    /// <summary>Sampling and uploading.</summary>
    public const string Running = "running";

    /// <summary>Sampling, uploads held back (pause); the reports stay buffered.</summary>
    public const string Paused = "paused";

    /// <summary>The server said stop collecting (downlink <c>stop</c> or <c>403</c>).</summary>
    public const string Stopped = "stopped";

    /// <summary>A non-retryable error (<c>400</c>, <c>413</c>): see <c>lastReasonCode</c>.</summary>
    public const string Failed = "failed";
}

public sealed record SearcherStatus
{
    public required Guid ParticipationId { get; init; }

    public required string DisplayName { get; init; }

    public required string SourceId { get; init; }

    public required string State { get; init; }

    /// <summary>Participation state in <c>operations</c> (<c>scanning</c> or <c>paused</c> while active).</summary>
    public string ParticipationState { get; init; } = "scanning";

    public required int BufferedReports { get; init; }

    public required long NextSeq { get; init; }

    public required long Uploaded { get; init; }

    public string? LastReasonCode { get; init; }

    public int ConsecutiveFailures { get; init; }
}

public sealed record RunStatus
{
    public required Guid RunId { get; init; }

    public required Guid IncidentId { get; init; }

    /// <summary><c>running</c>, <c>stopping</c> or <c>stopped</c>.</summary>
    public required string State { get; init; }

    public required long Seed { get; init; }

    public required DateTimeOffset StartedAt { get; init; }

    public required IReadOnlyList<SearcherStatus> Searchers { get; init; }

    /// <summary>Reason codes of participations that could not be checked out when the run stopped.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? CheckOutFailures { get; init; }
}

/// <summary>A refused control request: HTTP status and a reason code (no display text).</summary>
public sealed class ControlException(int status, string reasonCode) : Exception(reasonCode)
{
    public int Status { get; } = status;

    public string ReasonCode { get; } = reasonCode;
}

public static class ControlReasonCodes
{
    public const string SchemaInvalid = "request.schema-invalid";
    public const string RunNotFound = "simulation.run-not-found";
    public const string SearcherNotFound = "simulation.searcher-not-found";
    public const string TooManyRuns = "simulation.too-many-runs";
    public const string TooManySearchers = "simulation.too-many-searchers";
    public const string DependencyUnavailable = "dependency.unavailable";
}
