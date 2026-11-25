using System.ComponentModel.DataAnnotations;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Sar.Contracts;
using Sar.Hosting;

namespace Sar.Telemetry.Core;

/// <summary>
/// Configuration section <c>Sar:Telemetry:Defaults</c>: the NFR-402 defaults used for an incident whose
/// <c>incident-updated</c> event has not arrived. The values equal the deployment defaults of <c>operations</c>.
/// </summary>
public sealed class TelemetryDefaultsOptions
{
    public const string Section = "Sar:Telemetry:Defaults";

    [Range(0.1, 3600)]
    public double SamplingIntervalSec { get; set; } = 2;

    [Range(0.1, 3600)]
    public double UploadIntervalSec { get; set; } = 5;

    /// <summary>T1 = this multiple of the upload interval (FR-511).</summary>
    [Range(1.1, 100)]
    public double NoCommsUploadMultiple { get; set; } = 3;

    /// <summary>T2 (FR-511).</summary>
    [Range(1, 86_400)]
    public double LostContactAfterSec { get; set; } = 600;

    [Range(1, 1000)]
    public double LowAccuracyThresholdM { get; set; } = 20;

    [Range(0, 100)]
    public double LowBatteryPct { get; set; } = 20;

    [Range(0, 100)]
    public double CriticalBatteryPct { get; set; } = 10;

    public IncidentTelemetrySettings ToSettings() => new()
    {
        SamplingIntervalSec = SamplingIntervalSec,
        UploadIntervalSec = UploadIntervalSec,
        NoCommsAfterSec = UploadIntervalSec * NoCommsUploadMultiple,
        LostContactAfterSec = LostContactAfterSec,
        LowAccuracyThresholdM = LowAccuracyThresholdM,
        LowBatteryPct = LowBatteryPct,
        CriticalBatteryPct = CriticalBatteryPct,
    };
}

internal sealed class TelemetryDefaultsValidator : IValidateOptions<TelemetryDefaultsOptions>
{
    public ValidateOptionsResult Validate(string? name, TelemetryDefaultsOptions options) =>
        options.UploadIntervalSec * options.NoCommsUploadMultiple >= options.LostContactAfterSec
            ? ValidateOptionsResult.Fail($"Configuration '{TelemetryDefaultsOptions.Section}:LostContactAfterSec' is invalid: it must be greater than T1 (NoCommsUploadMultiple x UploadIntervalSec).")
            : options.CriticalBatteryPct >= options.LowBatteryPct
                ? ValidateOptionsResult.Fail($"Configuration '{TelemetryDefaultsOptions.Section}:CriticalBatteryPct' is invalid: it must be lower than LowBatteryPct.")
                : ValidateOptionsResult.Success;
}

public static class TelemetryCoreServiceCollectionExtensions
{
    /// <summary>Registers the validated NFR-402 defaults (startup fails naming the key when invalid).</summary>
    public static IServiceCollection AddTelemetryDefaults(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddValidatedOptions<TelemetryDefaultsOptions>(TelemetryDefaultsOptions.Section);
        services.AddValidatedOptions<IngestionOptions>(IngestionOptions.Section);
        services.AddValidatedOptions<MonitoringOptions>(MonitoringOptions.Section);
        services.AddSingleton<IValidateOptions<TelemetryDefaultsOptions>, TelemetryDefaultsValidator>();
        return services;
    }
}
