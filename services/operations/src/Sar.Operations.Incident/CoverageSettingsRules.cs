using Sar.Contracts;

namespace Sar.Operations.Incident;

/// <summary>The six coverage values of one settings version.</summary>
internal readonly record struct CoverageValues(
    double SweepWidthM,
    double RejectionAccuracyM,
    double OnFootSpeedThresholdKmh,
    double MaxPlausibleSpeedKmh,
    double GapTimeSec,
    double GapDistanceM)
{
    public static CoverageValues From(CoverageSettingsEntry entry) => new(
        entry.SweepWidthM, entry.RejectionAccuracyM, entry.OnFootSpeedThresholdKmh, entry.MaxPlausibleSpeedKmh, entry.GapTimeSec, entry.GapDistanceM);

    public CoverageSettingsEntry ToEntry(DateTimeOffset effectiveFrom) => new()
    {
        EffectiveFrom = effectiveFrom,
        SweepWidthM = SweepWidthM,
        RejectionAccuracyM = RejectionAccuracyM,
        OnFootSpeedThresholdKmh = OnFootSpeedThresholdKmh,
        MaxPlausibleSpeedKmh = MaxPlausibleSpeedKmh,
        GapTimeSec = GapTimeSec,
        GapDistanceM = GapDistanceM,
    };
}

/// <summary>Defaults, merging, and validation of coverage settings (ICD-004 section 1.6; FR-612 AC 2, NFR-402).</summary>
internal static class CoverageSettingsRules
{
    public static CoverageValues Defaults(CoverageSettingsOptions o) => new(
        o.SweepWidthM.Default, o.RejectionAccuracyM.Default, o.OnFootSpeedThresholdKmh.Default,
        o.MaxPlausibleSpeedKmh.Default, o.GapTimeSec.Default, o.GapDistanceM.Default);

    /// <summary>An absent field keeps its current value.</summary>
    public static CoverageValues Merge(CoverageValues current, CoverageSettingsInput? input) => input is null
        ? current
        : new CoverageValues(
            input.SweepWidthM ?? current.SweepWidthM,
            input.RejectionAccuracyM ?? current.RejectionAccuracyM,
            input.OnFootSpeedThresholdKmh ?? current.OnFootSpeedThresholdKmh,
            input.MaxPlausibleSpeedKmh ?? current.MaxPlausibleSpeedKmh,
            input.GapTimeSec ?? current.GapTimeSec,
            input.GapDistanceM ?? current.GapDistanceM);

    /// <summary>
    /// The name of the first setting that is outside its range or breaks a cross-field rule, or <see langword="null"/>.
    /// Cross-field rules: <c>rejectionAccuracyM</c> greater than the incident's low-accuracy threshold, and
    /// <c>maxPlausibleSpeedKmh</c> greater than <c>onFootSpeedThresholdKmh</c>.
    /// </summary>
    public static string? FindViolation(CoverageValues v, CoverageSettingsOptions o, double lowAccuracyThresholdM)
    {
        if (!InRange(v.SweepWidthM, o.SweepWidthM))
        {
            return "sweepWidthM";
        }

        if (!InRange(v.RejectionAccuracyM, o.RejectionAccuracyM) || v.RejectionAccuracyM <= lowAccuracyThresholdM)
        {
            return "rejectionAccuracyM";
        }

        if (!InRange(v.OnFootSpeedThresholdKmh, o.OnFootSpeedThresholdKmh))
        {
            return "onFootSpeedThresholdKmh";
        }

        if (!InRange(v.MaxPlausibleSpeedKmh, o.MaxPlausibleSpeedKmh) || v.MaxPlausibleSpeedKmh <= v.OnFootSpeedThresholdKmh)
        {
            return "maxPlausibleSpeedKmh";
        }

        if (!InRange(v.GapTimeSec, o.GapTimeSec))
        {
            return "gapTimeSec";
        }

        return InRange(v.GapDistanceM, o.GapDistanceM) ? null : "gapDistanceM";
    }

    private static bool InRange(double value, CoverageSettingLimit limit) =>
        double.IsFinite(value) && value >= limit.Min && value <= limit.Max;
}
