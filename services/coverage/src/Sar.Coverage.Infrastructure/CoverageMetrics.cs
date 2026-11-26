using System.Diagnostics.Metrics;

namespace Sar.Coverage.Infrastructure;

/// <summary>Metrics of the coverage computation (NFR-105: a received report is reflected in displayed coverage within 5 s, p95).</summary>
public static class CoverageMetrics
{
    public const string MeterName = "Sar.Coverage";

    private static readonly Meter Meter = new(MeterName);

    /// <summary>Seconds from the server receive time of a report (<c>receivedAt</c>) to the commit of the coverage event that reflects it.</summary>
    public static readonly Histogram<double> ReportToEventSeconds = Meter.CreateHistogram<double>(
        "sar.coverage.report_to_event_seconds",
        unit: "s",
        description: "Time from the server receive time of a report to the commit of the coverage event that reflects it");

    /// <summary>Duration of one processing cycle of one incident.</summary>
    public static readonly Histogram<double> CycleSeconds = Meter.CreateHistogram<double>(
        "sar.coverage.cycle_seconds",
        unit: "s",
        description: "Duration of one coverage processing cycle of one incident");
}
