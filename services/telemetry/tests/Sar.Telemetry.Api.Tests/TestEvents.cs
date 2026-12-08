using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Sar.Contracts;
using Sar.Telemetry.Infrastructure;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Telemetry.Api.Tests;

/// <summary>Builds <c>operations</c> events and seeds the read model through the projector (as the consumer would).</summary>
internal static class TestEvents
{
    public static readonly Guid OwnerId = Guid.Parse("3a9d6c20-8b14-4d7e-b5f1-2e6a0c9d7b33");
    public static readonly Guid StrangerId = Guid.Parse("4b0e7d31-9c25-4e8f-86a2-3f7b1d0e8c44");

    public static DateTimeOffset Now()
    {
        var ticks = DateTimeOffset.UtcNow.UtcTicks;
        return new DateTimeOffset(ticks - (ticks % TimeSpan.TicksPerMillisecond), TimeSpan.Zero);
    }

    private static readonly JsonElement Polygon = JsonSerializer.SerializeToElement(new { type = "Polygon", coordinates = new[] { new[] { new[] { 34.95, 31.01 }, new[] { 34.96, 31.01 }, new[] { 34.96, 31.02 }, new[] { 34.95, 31.01 } } } });

    public static EventEnvelope Incident(Guid incident, string mode = "exercise", DateTimeOffset? closedAt = null, IncidentTelemetrySettings? settings = null) => new()
    {
        Id = Guid.NewGuid(),
        Type = "sar.operations.incident-updated.v1",
        Source = "operations",
        Time = Now(),
        IncidentId = incident,
        Data = JsonSerializer.SerializeToElement(
            new IncidentUpdatedData
            {
                Incident = new IncidentSummary
                {
                    IncidentId = incident,
                    Name = "Exercise",
                    Mode = mode,
                    State = closedAt is null ? "open" : "closed",
                    PrimaryReferencePoint = new LatLon { Lat = 31.01, Lon = 34.95 },
                    SearchArea = Polygon,
                    SearchAreaShape = new SearchAreaShape { Type = "circle", RadiusM = 500 },
                    Version = closedAt is null ? 1 : 2,
                },
                OpenedAt = Now().AddHours(-2),
                ClosedAt = closedAt,
                Settings = settings ?? new IncidentTelemetrySettings
                {
                    SamplingIntervalSec = 2,
                    UploadIntervalSec = 5,
                    NoCommsAfterSec = 15,
                    LostContactAfterSec = 600,
                    LowAccuracyThresholdM = 20,
                    LowBatteryPct = 20,
                    CriticalBatteryPct = 10,
                },
            },
            ContractJson.Options),
    };

    public static EventEnvelope Participation(
        Guid incident,
        Guid participation,
        string state,
        IReadOnlyList<CollectionWindow> windows,
        bool simulated = true,
        Guid? userId = null,
        DateTimeOffset? endedAt = null,
        long version = 1) => new()
        {
            Id = Guid.NewGuid(),
            Type = "sar.operations.participation-upserted.v1",
            Source = "operations",
            Time = Now(),
            IncidentId = incident,
            Data = JsonSerializer.SerializeToElement(
            new ParticipationUpsertedData
            {
                ParticipationId = participation,
                UserId = userId,
                DisplayName = "Searcher 01",
                State = state,
                StateChangedAt = Now(),
                TrustLevel = "trained",
                IsSimulated = simulated,
                CollectionWindows = [.. windows],
                EndedAt = endedAt,
                Version = version,
            },
            ContractJson.Options),
        };

    public static async Task ProjectAsync(TelemetryFactory factory, params EventEnvelope[] events)
    {
        foreach (var envelope in events)
        {
            await using var scope = factory.Services.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<OperationsProjector>().ProjectAsync(envelope, CancellationToken.None);
        }
    }

    /// <summary>A scanning participation (open window since 10 minutes ago) in an open incident.</summary>
    public static async Task<(Guid Incident, Guid Participation)> SeedScanningAsync(TelemetryFactory factory, bool simulated = true, string mode = "exercise", Guid? userId = null, IncidentTelemetrySettings? settings = null)
    {
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        await ProjectAsync(
            factory,
            Incident(incident, mode, settings: settings),
            Participation(incident, participation, "scanning", [new CollectionWindow { From = Now().AddMinutes(-10) }], simulated, userId));
        return (incident, participation);
    }
}
