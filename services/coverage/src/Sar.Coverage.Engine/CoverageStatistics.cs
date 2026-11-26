namespace Sar.Coverage.Engine;

/// <summary>Coverage statistics of an incident's search area (ICD-002 section 5.3 <c>CoverageStats.searchArea</c>).</summary>
public sealed record CoverageStatistics(double CoveredPct, double LowAccuracySharePct)
{
    /// <summary>Coverage is always an estimate (FR-610, vision C-2); there is no way to construct a statistic that is not.</summary>
    public const bool IsEstimate = true;
}
