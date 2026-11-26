using Sar.Contracts;
using Sar.Coverage.Engine;
using CollectionWindow = Sar.Contracts.CollectionWindow;
using EngineCollectionWindow = Sar.Coverage.Engine.CollectionWindow;
using EngineSettingsEntry = Sar.Coverage.Engine.CoverageSettingsEntry;
using SettingsEntry = Sar.Contracts.CoverageSettingsEntry;

namespace Sar.Coverage.Infrastructure;

/// <summary>Maps the read models (contract types) to the engine's input types. The engine itself references no contract.</summary>
internal static class EngineMapping
{
    /// <summary>
    /// NFR-402 initial values, used when an event carries no <c>coverageSettingsHistory</c> (a producer older than ICD-004 v0.2):
    /// the incident then reads as these values from <c>openedAt</c>.
    /// </summary>
    public static readonly CoverageParameters InitialDefaults = new(
        SweepWidthM: 20,
        RejectionAccuracyM: 50,
        OnFootSpeedThresholdKmh: 10,
        MaxPlausibleSpeedKmh: 150,
        GapTimeSec: 120,
        GapDistanceM: 100);

    public static List<SettingsEntry> HistoryOf(IncidentUpdatedData data) =>
        data.CoverageSettingsHistory is { Count: > 0 } history
            ? [.. history.OrderBy(h => h.EffectiveFrom)]
            : [ToContract(data.OpenedAt, InitialDefaults)];

    public static CoverageSettingsHistory History(IncidentRow incident) => new(
        incident.SettingsHistory.Count > 0
            ? incident.SettingsHistory.Select(ToEngine)
            : [new EngineSettingsEntry(incident.OpenedAt, InitialDefaults)]);

    public static IReadOnlyList<EngineCollectionWindow> Windows(ParticipationRow participation) =>
        [.. participation.CollectionWindows.Select(w => new EngineCollectionWindow(w.From, w.To))];

    public static AeqdProjection Projection(IncidentRow incident) => new(incident.OriginLat, incident.OriginLon);

    public static TrackPointInput ToInput(TrackPointRow row) => new(row.SourceId, row.Seq, row.DeviceTime, row.Lat, row.Lon, row.HorizontalAccuracyM, row.LowAccuracy);

    private static EngineSettingsEntry ToEngine(SettingsEntry e) => new(
        e.EffectiveFrom,
        new CoverageParameters(e.SweepWidthM, e.RejectionAccuracyM, e.OnFootSpeedThresholdKmh, e.MaxPlausibleSpeedKmh, e.GapTimeSec, e.GapDistanceM));

    private static SettingsEntry ToContract(DateTimeOffset from, CoverageParameters p) => new()
    {
        EffectiveFrom = from,
        SweepWidthM = p.SweepWidthM,
        RejectionAccuracyM = p.RejectionAccuracyM,
        OnFootSpeedThresholdKmh = p.OnFootSpeedThresholdKmh,
        MaxPlausibleSpeedKmh = p.MaxPlausibleSpeedKmh,
        GapTimeSec = p.GapTimeSec,
        GapDistanceM = p.GapDistanceM,
    };
}
