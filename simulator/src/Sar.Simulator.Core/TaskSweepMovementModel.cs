namespace Sar.Simulator.Core;

/// <summary>
/// Movement of a searcher that can be given a task area (S6-09, FR-514, ADR-0024 rule 12): by default it follows its base model; while a task area is set it
/// lane-sweeps inside that polygon (the lane model of Sprint 3, one searcher, clipped to the polygon by the area), and it returns to the base model when the
/// task ends. Positions still reach the system only through the scanner interface (ADR-0011).
/// </summary>
public sealed class TaskSweepMovementModel : IMovementModel
{
    private readonly IMovementModel _baseModel;
    private readonly IRandomSource _random;
    private readonly double _laneSpacingMeters;
    private LaneSweepMovementModel? _taskModel;

    public TaskSweepMovementModel(IMovementModel baseModel, IRandomSource random, double laneSpacingMeters = LaneSweepOptions.DefaultIncidentSweepWidthMeters)
    {
        ArgumentNullException.ThrowIfNull(baseModel);
        ArgumentNullException.ThrowIfNull(random);
        _baseModel = baseModel;
        _random = random;
        _laneSpacingMeters = laneSpacingMeters;
    }

    /// <summary>True while the searcher sweeps a task area.</summary>
    public bool HasTaskArea => _taskModel is not null;

    public MovementSample Current => (_taskModel as IMovementModel ?? _baseModel).Current;

    public MovementSample Advance(TimeSpan elapsed) => (_taskModel as IMovementModel ?? _baseModel).Advance(elapsed);

    /// <summary>Starts sweeping the polygon (WGS 84 vertices), or returns to the base model with <see langword="null"/>. Setting the same area again changes nothing.</summary>
    public void SetTaskArea(IReadOnlyList<GeoPoint>? polygon)
    {
        if (polygon is null)
        {
            _taskModel = null;
            return;
        }

        _taskModel = new LaneSweepMovementModel(
            new PolygonSearchArea(polygon),
            _random,
            new LaneSweepOptions { SearcherCount = 1, SearcherIndex = 0, LaneSpacingMeters = _laneSpacingMeters });
    }
}
