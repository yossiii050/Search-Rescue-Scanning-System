using System.Text.RegularExpressions;

namespace Sar.Simulator.Core;

/// <summary>
/// Configuration for a single <see cref="SimulatedLocationSource"/> (ICD-001 section 2, ADR-0011 section 4).
/// </summary>
public sealed partial record SimulatedSourceOptions
{
    public const int ContractMaxReportsPerBatch = 500;

    [GeneratedRegex("^[a-z][a-z0-9]*(-[a-z0-9]+)*$", RegexOptions.CultureInvariant)]
    private static partial Regex CodePattern();

    public required Guid ParticipationId { get; init; }

    public required string SourceId { get; init; }

    public string SourceType { get; init; } = "simulator";

    public string PrecisionClass { get; init; } = "simulated";

    public string PositionSource { get; init; } = "simulated";

    public string? AppVersion { get; init; } = "0.1.0";

    public TimeSpan SamplingInterval { get; init; } = TimeSpan.FromSeconds(2);

    public TimeSpan UploadInterval { get; init; } = TimeSpan.FromSeconds(10);

    /// <summary>
    /// Whether a downlink <c>config</c> replaces the sampling and upload intervals, as on a device (ICD-001 section 4.1).
    /// Simulator runs keep the intervals they were started with (OQ-155).
    /// </summary>
    public bool FollowDownlinkIntervals { get; init; } = true;

    public long InitialSequenceNumber { get; init; }

    public int MaxReportsPerBatch { get; init; } = ContractMaxReportsPerBatch;

    public double? BatteryPct { get; init; }

    public bool? IsCharging { get; init; }

    public void Validate()
    {
        if (ParticipationId == Guid.Empty)
        {
            throw new ArgumentException("ParticipationId must not be empty.", nameof(ParticipationId));
        }

        if (string.IsNullOrWhiteSpace(SourceId) || SourceId.Length > 64)
        {
            throw new ArgumentException("SourceId must be between 1 and 64 non-whitespace characters.", nameof(SourceId));
        }

        ValidateCode(SourceType, nameof(SourceType));
        ValidateCode(PrecisionClass, nameof(PrecisionClass));
        ValidateCode(PositionSource, nameof(PositionSource));

        if (AppVersion is not null && AppVersion.Length > 64)
        {
            throw new ArgumentException("AppVersion must be at most 64 characters.", nameof(AppVersion));
        }

        if (SamplingInterval <= TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(nameof(SamplingInterval), SamplingInterval, "SamplingInterval must be strictly positive.");
        }

        if (UploadInterval <= TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(nameof(UploadInterval), UploadInterval, "UploadInterval must be strictly positive.");
        }

        if (InitialSequenceNumber < 0)
        {
            throw new ArgumentOutOfRangeException(
                nameof(InitialSequenceNumber),
                InitialSequenceNumber,
                "InitialSequenceNumber must be non-negative.");
        }

        if (MaxReportsPerBatch is < 1 or > ContractMaxReportsPerBatch)
        {
            throw new ArgumentOutOfRangeException(
                nameof(MaxReportsPerBatch),
                MaxReportsPerBatch,
                $"MaxReportsPerBatch must be between 1 and {ContractMaxReportsPerBatch}.");
        }

        if (BatteryPct is not null && (!double.IsFinite(BatteryPct.Value) || BatteryPct.Value < 0.0 || BatteryPct.Value > 100.0))
        {
            throw new ArgumentOutOfRangeException(nameof(BatteryPct), BatteryPct, "BatteryPct must be finite and within [0, 100].");
        }
    }

    private static void ValidateCode(string value, string paramName)
    {
        if (string.IsNullOrEmpty(value) || value.Length > 64 || !CodePattern().IsMatch(value))
        {
            throw new ArgumentException($"{paramName} must match the contract open-catalog kebab-case code pattern.", paramName);
        }
    }
}
