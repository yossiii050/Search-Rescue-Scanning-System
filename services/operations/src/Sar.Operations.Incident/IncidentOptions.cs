using System.ComponentModel.DataAnnotations;
using Microsoft.Extensions.Options;

namespace Sar.Operations.Incident;

/// <summary>
/// Configuration section <c>Sar:Operations:Incident</c>: the deployment defaults of a new incident (FR-202, FR-207 AC 1, NFR-402).
/// The default radius is a deployment choice until the field-statistics question (SRS OQ-S6) gives a basis (ICD4-OP-2).
/// </summary>
public sealed class IncidentOptions
{
    public const string Section = "Sar:Operations:Incident";

    /// <summary>Default search-area radius in meters (FR-207 AC 1).</summary>
    [Range(1, 100_000)]
    public double DefaultSearchRadiusM { get; set; } = 500;

    /// <summary>Modes the deployment allows. Version 1: only <c>exercise</c> (FR-202 AC 1).</summary>
    [Required, MinLength(1)]
    public List<string> AllowedModes { get; set; } = ["exercise"];

    /// <summary>Mode of an incident whose request names none.</summary>
    [Required]
    public string DefaultMode { get; set; } = "exercise";

    [Range(0.1, 3600)]
    public double SamplingIntervalSec { get; set; } = 2;

    [Range(0.1, 3600)]
    public double UploadIntervalSec { get; set; } = 5;

    /// <summary>T1 = this multiple of the upload interval (FR-511, NFR-402).</summary>
    [Range(1.1, 100)]
    public double NoCommsUploadMultiple { get; set; } = 3;

    /// <summary>T2 (FR-511, NFR-402).</summary>
    [Range(1, 86_400)]
    public double LostContactAfterSec { get; set; } = 600;

    [Range(1, 1000)]
    public double LowAccuracyThresholdM { get; set; } = 20;

    [Range(0, 100)]
    public double LowBatteryPct { get; set; } = 20;

    [Range(0, 100)]
    public double CriticalBatteryPct { get; set; } = 10;

    /// <summary>Catalogs and search-area limits (FR-203, FR-205, FR-207, FR-210, FR-213; ICD-004 section 1.8). Deployment configuration: adding a code needs no code change (NFR-1103).</summary>
    public IncidentCatalogOptions Catalogs { get; set; } = new();

    /// <summary>Defaults and allowed ranges of the coverage settings (NFR-402, FR-612).</summary>
    public CoverageSettingsOptions Coverage { get; set; } = new();
}

/// <summary>The catalogs of <c>GET /v1/catalogs</c> (codes only, ADR-0017) and the search-area radius limits.</summary>
public sealed class IncidentCatalogOptions
{
    public List<string> IncidentTypes { get; set; } = ["adult", "child", "elderly-dementia", "other"];

    public List<string> SensitivityLevels { get; set; } = ["standard", "sensitive"];

    public List<string> ReferencePointTypes { get; set; } = ["ipp", "pls", "lkp", "family-report", "verified-finding", "other"];

    public List<string> ReferencePointConfidences { get; set; } = ["low", "medium", "high"];

    public List<string> SubjectOutcomes { get; set; } = ["found-alive", "found-deceased", "other"];

    public List<string> IncidentOutcomes { get; set; } = ["found-alive", "found-deceased", "stopped-without-finding", "false-alarm", "exercise", "other"];

    /// <summary>Task types (ICD-004 section 1.8, FR-402 AC 1): only <c>area-scan</c> in the MVP.</summary>
    public List<string> TaskTypes { get; set; } = ["area-scan"];

    /// <summary>Smallest allowed search-area radius in meters (ICD-004 section 1.8).</summary>
    [Range(1, 100_000)]
    public double MinRadiusM { get; set; } = 50;

    /// <summary>Largest allowed search-area radius in meters.</summary>
    [Range(1, 1_000_000)]
    public double MaxRadiusM { get; set; } = 50_000;
}

internal sealed class IncidentOptionsValidator : IValidateOptions<IncidentOptions>
{
    public ValidateOptionsResult Validate(string? name, IncidentOptions options)
    {
        var failures = new List<string>();
        if (!options.AllowedModes.Contains(options.DefaultMode, StringComparer.Ordinal))
        {
            failures.Add($"Configuration '{IncidentOptions.Section}:DefaultMode' is invalid: it must be one of AllowedModes.");
        }

        if (options.UploadIntervalSec * options.NoCommsUploadMultiple >= options.LostContactAfterSec)
        {
            failures.Add($"Configuration '{IncidentOptions.Section}:LostContactAfterSec' is invalid: it must be greater than T1 (NoCommsUploadMultiple x UploadIntervalSec).");
        }

        if (options.CriticalBatteryPct >= options.LowBatteryPct)
        {
            failures.Add($"Configuration '{IncidentOptions.Section}:CriticalBatteryPct' is invalid: it must be lower than LowBatteryPct.");
        }

        var catalogs = options.Catalogs;
        if (!(catalogs.MinRadiusM <= options.DefaultSearchRadiusM && options.DefaultSearchRadiusM <= catalogs.MaxRadiusM))
        {
            failures.Add($"Configuration '{IncidentOptions.Section}:DefaultSearchRadiusM' is invalid: it must lie between Catalogs:MinRadiusM and Catalogs:MaxRadiusM.");
        }

        foreach (var (catalogName, codes) in new (string, List<string>)[]
        {
            (nameof(catalogs.IncidentTypes), catalogs.IncidentTypes), (nameof(catalogs.SensitivityLevels), catalogs.SensitivityLevels),
            (nameof(catalogs.ReferencePointTypes), catalogs.ReferencePointTypes), (nameof(catalogs.ReferencePointConfidences), catalogs.ReferencePointConfidences),
            (nameof(catalogs.SubjectOutcomes), catalogs.SubjectOutcomes), (nameof(catalogs.IncidentOutcomes), catalogs.IncidentOutcomes),
        })
        {
            if (codes.Count == 0 || codes.Any(string.IsNullOrWhiteSpace) || codes.Distinct(StringComparer.Ordinal).Count() != codes.Count)
            {
                failures.Add($"Configuration '{IncidentOptions.Section}:Catalogs:{catalogName}' is invalid: it needs at least one code, and codes must be non-empty and unique.");
            }
        }

        if (!catalogs.IncidentTypes.Contains("other", StringComparer.Ordinal) || !catalogs.SensitivityLevels.Contains("standard", StringComparer.Ordinal))
        {
            failures.Add($"Configuration '{IncidentOptions.Section}:Catalogs' is invalid: IncidentTypes needs the default code 'other' and SensitivityLevels the default 'standard'.");
        }

        AddCoverageFailures(options, failures);
        return failures.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(failures);
    }

    private static void AddCoverageFailures(IncidentOptions options, List<string> failures)
    {
        var c = options.Coverage;
        foreach (var (name, limit) in new (string, CoverageSettingLimit)[]
        {
            (nameof(c.SweepWidthM), c.SweepWidthM),
            (nameof(c.RejectionAccuracyM), c.RejectionAccuracyM),
            (nameof(c.OnFootSpeedThresholdKmh), c.OnFootSpeedThresholdKmh),
            (nameof(c.MaxPlausibleSpeedKmh), c.MaxPlausibleSpeedKmh),
            (nameof(c.GapTimeSec), c.GapTimeSec),
            (nameof(c.GapDistanceM), c.GapDistanceM),
        })
        {
            if (!(double.IsFinite(limit.Min) && double.IsFinite(limit.Max) && double.IsFinite(limit.Default) && limit.Min > 0 && limit.Min <= limit.Default && limit.Default <= limit.Max))
            {
                failures.Add($"Configuration '{IncidentOptions.Section}:Coverage:{name}' is invalid: it needs 0 < Min <= Default <= Max.");
            }
        }

        if (CoverageSettingsRules.FindViolation(CoverageSettingsRules.Defaults(c), c, options.LowAccuracyThresholdM) is { } field)
        {
            failures.Add($"Configuration '{IncidentOptions.Section}:Coverage:{char.ToUpperInvariant(field[0])}{field[1..]}' is invalid: the defaults break a cross-field rule (RejectionAccuracyM > LowAccuracyThresholdM, MaxPlausibleSpeedKmh > OnFootSpeedThresholdKmh).");
        }
    }
}
