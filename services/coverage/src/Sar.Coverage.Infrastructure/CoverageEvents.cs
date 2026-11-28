using System.Text.Json;
using Sar.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Coverage.Infrastructure;

/// <summary>Builders of the <c>coverage</c> events (ICD-003 sections 3.6 to 3.8), each with its stream sequence (ICD-002 section 1).</summary>
internal static class CoverageEvents
{
    public const string UpdatedType = "sar.coverage.updated.v1";
    public const string GapsUpdatedType = "sar.coverage.gaps-updated.v1";

    public static CoverageStats Stats(double coveredPct, double lowAccuracySharePct, string taskStatsJson = "[]") => new()
    {
        SearchArea = new CoveragePart { CoveredPct = coveredPct, LowAccuracySharePct = lowAccuracySharePct },
        Tasks = [.. JsonSerializer.Deserialize<List<JsonElement>>(taskStatsJson, ContractJson.Options)!], // per-task statistics (ADR-0024 rule 17)
        IsEstimate = true, // FR-610
    };

    public static EventEnvelope Updated(Guid incident, long seq, DateTimeOffset now, IReadOnlyList<CoverageItem> upserted, IReadOnlyList<Guid> removed, CoverageStats stats) =>
        Envelope(UpdatedType, incident, seq, now, new CoverageUpdatedData { Upserted = upserted, RemovedItemIds = removed, Stats = stats });

    public static EventEnvelope GapsUpdated(Guid incident, long seq, DateTimeOffset now, CoverageGaps gaps) =>
        Envelope(GapsUpdatedType, incident, seq, now, gaps);

    private static EventEnvelope Envelope<T>(string type, Guid incident, long seq, DateTimeOffset now, T data) => new()
    {
        Id = Guid.NewGuid(),
        Type = type,
        Source = "coverage",
        Time = now,
        IncidentId = incident,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(data, ContractJson.Options),
    };
}
