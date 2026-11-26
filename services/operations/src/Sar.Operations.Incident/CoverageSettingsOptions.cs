namespace Sar.Operations.Incident;

/// <summary>Default and allowed range of one coverage setting (deployment configuration, ICD-004 section 1.6).</summary>
public sealed class CoverageSettingLimit
{
    public double Default { get; set; }

    public double Min { get; set; }

    public double Max { get; set; }
}

/// <summary>
/// Configuration section <c>Sar:Operations:Incident:Coverage</c>: defaults and allowed ranges of the per-incident
/// coverage settings (NFR-402 initial values, FR-612). The ranges are deployment configuration, not contract.
/// </summary>
public sealed class CoverageSettingsOptions
{
    public CoverageSettingLimit SweepWidthM { get; set; } = new() { Default = 20, Min = 2, Max = 200 };

    public CoverageSettingLimit RejectionAccuracyM { get; set; } = new() { Default = 50, Min = 5, Max = 500 };

    public CoverageSettingLimit OnFootSpeedThresholdKmh { get; set; } = new() { Default = 10, Min = 2, Max = 50 };

    public CoverageSettingLimit MaxPlausibleSpeedKmh { get; set; } = new() { Default = 150, Min = 20, Max = 1000 };

    public CoverageSettingLimit GapTimeSec { get; set; } = new() { Default = 120, Min = 10, Max = 3600 };

    public CoverageSettingLimit GapDistanceM { get; set; } = new() { Default = 100, Min = 5, Max = 5000 };
}
