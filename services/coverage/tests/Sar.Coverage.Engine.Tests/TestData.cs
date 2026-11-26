using NetTopologySuite.Geometries;

namespace Sar.Coverage.Engine.Tests;

/// <summary>Builders for tests. Points are placed with the WGS 84 ellipsoid's meters per degree, independent of the engine's projection.</summary>
internal static class TestData
{
    public const double OriginLat = 31.0;
    public const double OriginLon = 34.95;
    public const int BucketSeconds = 300;

    public static readonly DateTimeOffset T0 = new(2026, 11, 25, 8, 0, 0, TimeSpan.Zero);

    public static readonly CoverageParameters Defaults = new(
        SweepWidthM: 20,
        RejectionAccuracyM: 50,
        OnFootSpeedThresholdKmh: 10,
        MaxPlausibleSpeedKmh: 150,
        GapTimeSec: 120,
        GapDistanceM: 100);

    public static readonly Guid Participation = new("7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02");

    public static AeqdProjection Projection { get; } = new(OriginLat, OriginLon);

    public static CoverageSettingsHistory History(params CoverageSettingsEntry[] entries) =>
        new(entries.Length > 0 ? entries : [new CoverageSettingsEntry(T0.AddHours(-1), Defaults)]);

    public static IReadOnlyList<CollectionWindow> OpenWindow { get; } = [new CollectionWindow(T0.AddHours(-1), null)];

    /// <summary>Latitude and longitude of a point <paramref name="eastM"/> east and <paramref name="northM"/> north of the origin.</summary>
    public static (double Lat, double Lon) At(double eastM, double northM)
    {
        const double a = 6378137.0;
        const double e2 = 0.00669437999014;
        var phi = OriginLat * Math.PI / 180.0;
        var w = 1 - (e2 * Math.Sin(phi) * Math.Sin(phi));
        var meridian = a * (1 - e2) / Math.Pow(w, 1.5);
        var primeVertical = a / Math.Sqrt(w);
        return (
            OriginLat + (northM / meridian * 180.0 / Math.PI),
            OriginLon + (eastM / (primeVertical * Math.Cos(phi)) * 180.0 / Math.PI));
    }

    public static TrackPointInput Point(
        double seconds,
        double eastM,
        double northM,
        double accuracyM = 5,
        bool lowAccuracy = false,
        long seq = 0,
        string source = "src")
    {
        var (lat, lon) = At(eastM, northM);
        return new TrackPointInput(source, seq, T0.AddSeconds(seconds), lat, lon, accuracyM, lowAccuracy);
    }

    /// <summary>A straight walk: one point every <paramref name="stepSeconds"/> seconds, <paramref name="stepM"/> meters apart, heading east.</summary>
    public static List<TrackPointInput> Walk(int count, double stepM = 5, double stepSeconds = 4, double startSeconds = 0, double startEast = 0, double north = 0)
    {
        var list = new List<TrackPointInput>(count);
        for (var i = 0; i < count; i++)
        {
            list.Add(Point(startSeconds + (i * stepSeconds), startEast + (i * stepM), north, seq: i));
        }

        return list;
    }

    public static TrackAnalysis Analyze(IEnumerable<TrackPointInput> points, CoverageSettingsHistory? history = null, IReadOnlyList<CollectionWindow>? windows = null) =>
        TrackAnalyzer.Analyze(points, windows ?? OpenWindow, history ?? History(), Projection);

    public static IReadOnlyList<EngineItem> Items(IEnumerable<TrackPointInput> points, CoverageSettingsHistory? history = null, IReadOnlyList<CollectionWindow>? windows = null) =>
        CoverageItems.Build(Participation, Analyze(points, history, windows), BucketSeconds);

    /// <summary>Area of the union of all items (square meters, in the local plane).</summary>
    public static double UnionArea(IEnumerable<EngineItem> items)
    {
        var list = items.Select(i => i.Geometry).ToList();
        return list.Count == 0 ? 0 : NetTopologySuite.Operation.Union.UnaryUnionOp.Union(list)?.Area ?? 0;
    }

    public static double Disc(double sweepWidthM) => Math.PI * Math.Pow(sweepWidthM / 2, 2);

    /// <summary>True when the two items have the same id and the same shape (symmetric difference area below a millimeter-scale tolerance).</summary>
    public static bool SameItem(EngineItem a, EngineItem b) =>
        a.ItemId == b.ItemId
        && a.Quality == b.Quality
        && a.FromTime == b.FromTime
        && a.ToTime == b.ToTime
        && a.SweepWidthM == b.SweepWidthM
        && a.Geometry.SymmetricDifference(b.Geometry).Area < 1e-6;

    public static Dictionary<Guid, EngineItem> ById(IEnumerable<EngineItem> items) => items.ToDictionary(i => i.ItemId);
}
