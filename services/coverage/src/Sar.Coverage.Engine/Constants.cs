namespace Sar.Coverage.Engine;

/// <summary>Status of a track point (ADR-0018 rule 2). Open catalog; these are the codes the engine produces.</summary>
public static class PointStatus
{
    public const string Used = "used";
    public const string LowAccuracy = "low-accuracy";
    public const string ExcludedAccuracy = "excluded-accuracy";
    public const string ExcludedJump = "excluded-jump";
    public const string OutsideWindow = "outside-window";

    /// <summary>A kept point takes part in segments and coverage.</summary>
    public static bool IsKept(string status) => status is Used or LowAccuracy;
}

/// <summary>Status of the segment between two consecutive kept points (ADR-0018 rule 4).</summary>
public static class SegmentStatus
{
    public const string Coverage = "coverage";
    public const string Gap = "gap";
    public const string OverFootSpeed = "over-foot-speed";
}

/// <summary>Quality of a coverage item (FR-605).</summary>
public static class CoverageQuality
{
    public const string Normal = "normal";
    public const string LowAccuracy = "low-accuracy";
}

/// <summary>Type and depth of an item (FR-602). The MVP produces only Area and Thorough.</summary>
public static class CoverageItemKinds
{
    public const string Area = "area";
    public const string Thorough = "thorough";
}
