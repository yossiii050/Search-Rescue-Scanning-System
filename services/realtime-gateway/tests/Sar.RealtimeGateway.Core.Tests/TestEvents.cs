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

    public static EventEnvelope ParticipationUpserted(long seq, Guid participation) =>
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
                Version = 3,
            });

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
