using System.Text.Json.Serialization;

namespace Sar.Simulator.Api;

/// <summary>Body of <c>POST /v1/simulator/runs</c>. The control API is internal to the demo tooling (docs/icd/README.md); see the simulator README.</summary>
public sealed record StartRunRequest
{
    public required Guid IncidentId { get; init; }

    /// <summary>Number of simulated searchers (1 to the configured maximum).</summary>
    public required int Count { get; init; }

    /// <summary>Seed of the deterministic run (NFR-1105): the same seed and area give the same tracks.</summary>
    public long Seed { get; init; }

    public required RunArea Area { get; init; }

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
