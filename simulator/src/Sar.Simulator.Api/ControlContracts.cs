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

    /// <summary>Number of simulated searchers (1 to the configured maximum).</summary>
    public required int Count { get; init; }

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
