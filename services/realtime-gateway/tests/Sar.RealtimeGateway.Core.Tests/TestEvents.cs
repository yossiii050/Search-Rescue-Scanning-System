using System.Text.Json;
using Sar.Contracts;
using Sar.RealtimeGateway.Core;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.RealtimeGateway.Core.Tests;

internal static class TestEvents
{
    public static readonly Guid Incident = Guid.Parse("11111111-1111-4111-8111-111111111111");
    public static readonly Guid P1 = Guid.Parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1");
    public static readonly Guid P2 = Guid.Parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2");
    public static readonly DateTimeOffset T0 = new(2026, 11, 26, 10, 0, 0, TimeSpan.Zero);

    public static EventEnvelope Reports(long? seq, Guid participation, params (double Lat, double Lon, int DeviceSecond)[] reports) =>
        Envelope(
            ConsumedEvents.ReportsAccepted,
            seq,
            new ReportsAcceptedData
            {
                ParticipationId = participation,
                SourceId = "sim-1",
                SourceType = "simulator",
                PrecisionClass = "high",
                Reports = [.. reports.Select((r, i) => new AcceptedReport
                {
                    Seq = i + 1,
                    DeviceTime = T0.AddSeconds(r.DeviceSecond),
                    Lat = r.Lat,
                    Lon = r.Lon,
                    HorizontalAccuracyM = 5,
                    ReceivedAt = T0.AddSeconds(r.DeviceSecond + 1),
                    LowAccuracy = false,
                })],
            });

    public static EventEnvelope CommStatus(long seq, Guid participation, string status, string previous = "ok") =>
        Envelope(ConsumedEvents.CommStatusChanged, seq, new CommStatusChangedData { ParticipationId = participation, CommStatus = status, PreviousCommStatus = previous, LastDataReceivedAt = T0 });

    public static EventEnvelope SourceFlag(long seq, Guid participation, string flag, bool active) =>
        Envelope(ConsumedEvents.SourceFlagged, seq, new SourceFlaggedData { ParticipationId = participation, SourceId = "sim-1", Flag = flag, Active = active });

    public static EventEnvelope ParticipationUpserted(long seq, Guid participation, IReadOnlyList<string>? appointments = null) =>
        Envelope(
            ConsumedEvents.ParticipationUpserted,
            seq,
            new ParticipationUpsertedData
            {
                ParticipationId = participation,
                DisplayName = "Sim 1",
                State = "scanning",
                StateChangedAt = T0,
                TrustLevel = "trained",
                IsSimulated = true,
                CollectionWindows = [],
                Appointments = appointments,
                Version = 3,
            });

    private static readonly JsonElement Square = JsonSerializer.SerializeToElement(new { type = "Polygon", coordinates = new[] { new[] { new[] { 35.21, 31.77 }, new[] { 35.211, 31.77 }, new[] { 35.211, 31.771 }, new[] { 35.21, 31.77 } } } });

    public static EventEnvelope CoverageUpdated(long? seq, Guid? itemId = null, params Guid[] removed) =>
        Envelope(
            ConsumedEvents.CoverageUpdated,
            seq,
            new CoverageUpdatedData
            {
                Upserted =
                [
                    new CoverageItem
                    {
                        ItemId = itemId ?? Guid.Parse("c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e07"),
                        ParticipationId = P1,
                        SourceType = "simulator",
                        Type = "area",
                        Depth = "thorough",
                        Quality = "normal",
                        Geometry = Square,
                        FromTime = T0,
                        ToTime = T0.AddSeconds(30),
                        SweepWidthM = 20,
                    },
                ],
                RemovedItemIds = removed,
                Stats = new CoverageStats { SearchArea = new CoveragePart { CoveredPct = 12.5, LowAccuracySharePct = 3.1 }, Tasks = [], IsEstimate = true },
            });

    public static EventEnvelope CoverageGaps(long? seq) =>
        Envelope(ConsumedEvents.CoverageGapsUpdated, seq, new CoverageGaps { Uncovered = Square, ComputedAt = T0.AddSeconds(5), IsEstimate = true });

    public static EventEnvelope Envelope<T>(string type, long? seq, T data) => new()
    {
        Id = Guid.NewGuid(),
        Type = type,
        Source = type.Split('.')[1],
        Time = T0,
        IncidentId = Incident,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(data, ContractJson.Options),
    };

    /// <summary>Asserts that a message is valid against the live message schemas (c2-realtime.v1.yaml refers to them) and returns its JSON.</summary>
    public static JsonElement AssertValid(AnyLiveMessage message)
    {
        var json = JsonSerializer.Serialize(message, ContractJson.Options);
        var result = ContractSchemas.Validate("c2", "AnyLiveMessage", json);
        Assert.True(result.IsValid, $"{json}\n{string.Join('\n', result.Errors)}");
        return JsonSerializer.Deserialize<JsonElement>(json);
    }
}
