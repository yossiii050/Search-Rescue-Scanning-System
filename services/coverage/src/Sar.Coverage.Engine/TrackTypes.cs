namespace Sar.Coverage.Engine;

/// <summary>An accepted report as the engine sees it (ICD-003 section 3.1).</summary>
public sealed record TrackPointInput(
    string SourceId,
    long Seq,
    DateTimeOffset DeviceTime,
    double Latitude,
    double Longitude,
    double HorizontalAccuracyM,
    bool LowAccuracy);

/// <summary>
/// A track point with its status. <see cref="SegmentFromPrevious"/> is the status of the segment from
/// the previous kept point; it is absent on the first kept point and on excluded points (ICD-002 section 4.2).
/// </summary>
public sealed record AnalyzedPoint(
    TrackPointInput Input,
    double X,
    double Y,
    string Status,
    string? SegmentFromPrevious,
    double SweepWidthM,
    Guid? TeamId = null,
    Guid? TaskId = null)
{
    public DateTimeOffset DeviceTime => Input.DeviceTime;

    public bool IsKept => PointStatus.IsKept(Status);
}

/// <summary>A segment between two consecutive kept points (ADR-0018 rule 4).</summary>
public sealed record AnalyzedSegment(
    AnalyzedPoint From,
    AnalyzedPoint To,
    string Status,
    string Quality,
    double LengthM,
    double SweepWidthM,
    Guid? TeamId = null,
    Guid? TaskId = null);

/// <summary>Result of analyzing one participation's points: every point with its status, and the segments.</summary>
public sealed record TrackAnalysis(
    IReadOnlyList<AnalyzedPoint> Points,
    IReadOnlyList<AnalyzedSegment> Segments);

/// <summary>
/// The team and task a participation was attributed to at some time, and the sweep width of that task at that time (ADR-0024 rule 17, FR-601 AC 1).
/// A <see langword="null"/> sweep width keeps the incident's setting.
/// </summary>
public sealed record Attribution(Guid? TeamId, Guid? TaskId, double? SweepWidthM)
{
    public static Attribution None { get; } = new(null, null, null);
}
