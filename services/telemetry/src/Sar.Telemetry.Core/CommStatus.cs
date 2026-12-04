using Sar.Contracts;

namespace Sar.Telemetry.Core;

/// <summary>Communication status codes of FR-511 (ICD-002 section 5.2). </summary>
public static class CommStatus
{
    public const string Ok = "ok";
    public const string NoComms = "no-comms";
    public const string LostContact = "lost-contact";
    public const string ProbablyBatteryDepleted = "probably-battery-depleted";
}

/// <summary>
/// Classifies a participant's communication status from the server receive time of its latest data (FR-511 AC 1, 4): <c>no-comms</c> after T1,
/// <c>lost-contact</c> after T2 (<c>probably-battery-depleted</c> instead when the silence follows a Battery critical event, FR-511 AC 3),
/// <c>ok</c> as soon as new data arrives. T1 and T2 are per-incident settings (NFR-402).
/// </summary>
public static class CommStatusRule
{
    public static string Classify(DateTimeOffset now, DateTimeOffset lastDataReceivedAt, IncidentTelemetrySettings settings, bool batteryCritical = false)
    {
        ArgumentNullException.ThrowIfNull(settings);
        var silence = (now - lastDataReceivedAt).TotalSeconds;
        if (silence > settings.LostContactAfterSec)
        {
            return batteryCritical ? CommStatus.ProbablyBatteryDepleted : CommStatus.LostContact;
        }

        return silence > settings.NoCommsAfterSec ? CommStatus.NoComms : CommStatus.Ok;
    }
}

/// <summary>Clock skew (FR-507): the device clock differs from the server clock by more than the threshold.</summary>
public static class ClockSkewRule
{
    /// <summary>The skew in seconds (absolute value of server receive time minus device send time).</summary>
    public static double SkewSeconds(DateTimeOffset sentAt, DateTimeOffset receivedAt) => Math.Abs((receivedAt - sentAt).TotalSeconds);

    public static bool Exceeds(DateTimeOffset sentAt, DateTimeOffset receivedAt, TimeSpan threshold) => SkewSeconds(sentAt, receivedAt) > threshold.TotalSeconds;
}

/// <summary>Configuration section <c>Sar:Telemetry:Monitoring</c>.</summary>
public sealed class MonitoringOptions
{
    public const string Section = "Sar:Telemetry:Monitoring";

    /// <summary>How often the communication status of all participants is evaluated.</summary>
    [System.ComponentModel.DataAnnotations.Range(0.05, 3600)]
    public double CheckIntervalSec { get; set; } = 1;
}
