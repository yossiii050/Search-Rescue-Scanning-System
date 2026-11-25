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

        return failures.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(failures);
    }
}
