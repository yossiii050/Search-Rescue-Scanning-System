using System.Text.Json;
using Npgsql;
using Sar.Contracts;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Coverage.Api.Tests;

/// <summary>Builders for the bus events the service consumes, and read access to its database.</summary>
internal static class TestEvents
{
    public static readonly DateTimeOffset T0 = new(2026, 11, 25, 8, 0, 0, TimeSpan.Zero);

    private static readonly JsonElement Polygon = JsonSerializer.SerializeToElement(new { type = "Polygon", coordinates = new[] { new[] { new[] { 34.95, 31.01 }, new[] { 34.96, 31.01 }, new[] { 34.96, 31.02 }, new[] { 34.95, 31.01 } } } });

    public static CoverageSettingsEntry Settings(DateTimeOffset from, double sweepWidthM = 20) => new()
    {
        EffectiveFrom = from,
        SweepWidthM = sweepWidthM,
        RejectionAccuracyM = 50,
        OnFootSpeedThresholdKmh = 10,
        MaxPlausibleSpeedKmh = 150,
        GapTimeSec = 120,
        GapDistanceM = 100,
    };

    public static EventEnvelope Incident(Guid incident, long version = 1, double lat = 31.01, double lon = 34.95, IReadOnlyList<CoverageSettingsEntry>? history = null, bool withHistory = true, double radiusM = 500, string shapeType = "circle", DateTimeOffset? disconnectedAt = null) => new()
    {
        Id = Guid.NewGuid(),
        Type = "sar.operations.incident-updated.v1",
        Source = "operations",
        Time = T0.AddSeconds(version),
        IncidentId = incident,
        StreamSeq = version,
        Data = JsonSerializer.SerializeToElement(
            new IncidentUpdatedData
            {
                Incident = new IncidentSummary
                {
                    IncidentId = incident,
                    Name = "Exercise",
                    Mode = "exercise",
                    State = "open",
                    PrimaryReferencePoint = new LatLon { Lat = lat, Lon = lon },
                    SearchArea = Polygon,
                    SearchAreaShape = new SearchAreaShape { Type = shapeType, RadiusM = shapeType == "circle" ? radiusM : null },
                    Version = version,
                    DisconnectedAt = disconnectedAt,
                },
                OpenedAt = T0,
                Settings = new IncidentTelemetrySettings
                {
                    SamplingIntervalSec = 2,
                    UploadIntervalSec = 5,
                    NoCommsAfterSec = 15,
                    LostContactAfterSec = 600,
                    LowAccuracyThresholdM = 20,
                    LowBatteryPct = 20,
                    CriticalBatteryPct = 10,
                },
                CoverageSettingsHistory = withHistory ? [.. history ?? [Settings(T0)]] : null,
            },
            ContractJson.Options),
    };

    public static EventEnvelope Participation(Guid incident, Guid participation, long version, IReadOnlyList<CollectionWindow> windows, Guid? taskId = null, Guid? teamId = null, Guid? userId = null, string state = "scanning") => new()
    {
        Id = Guid.NewGuid(),
        Type = "sar.operations.participation-upserted.v1",
        Source = "operations",
        Time = T0.AddSeconds(version),
        IncidentId = incident,
        StreamSeq = 100 + version,
        Data = JsonSerializer.SerializeToElement(
            new ParticipationUpsertedData
            {
                ParticipationId = participation,
                DisplayName = "Searcher 1",
                State = state,
                StateChangedAt = T0,
                TrustLevel = "trained",
                IsSimulated = userId is null,
                UserId = userId,
                TeamId = teamId,
                TaskId = taskId,
                CollectionWindows = [.. windows],
                Version = version,
            },
            ContractJson.Options),
    };

    private static double[] Pos(double lon, double lat) => [lon, lat];

    public static EventEnvelope TaskUpserted(Guid incident, Guid task, long version, double sweepWidthM = 30, bool withArea = true, double eastLon = 34.953, DateTimeOffset? at = null) => new()
    {
        Id = Guid.NewGuid(),
        Type = "sar.operations.task-upserted.v1",
        Source = "operations",
        Time = at ?? T0.AddSeconds(version),
        IncidentId = incident,
        StreamSeq = 200 + version,
        Data = JsonSerializer.SerializeToElement(
            new IncidentTask
            {
                TaskId = task,
                IncidentId = incident,
                Name = "North ridge",
                Type = "area-scan",
                Geometry = withArea
                    ? JsonSerializer.SerializeToElement(new { type = "Polygon", coordinates = new[] { new[] { Pos(34.949, 31.009), Pos(eastLon, 31.009), Pos(eastLon, 31.011), Pos(34.949, 31.011), Pos(34.949, 31.009) } } })
                    : null,
                SweepWidthM = sweepWidthM,
                State = "created",
                ExtendsBeyondSearchArea = false,
                Assignments = [],
                CreatedAt = T0,
                CreatedBy = "dev:ic",
                Version = version,
            },
            ContractJson.Options),
    };

    public static CollectionWindow Window(DateTimeOffset from, DateTimeOffset? to = null) => new() { From = from, To = to };

    public static AcceptedReport Report(long seq, double secondsFromT0, double eastM = 0, double accuracyM = 5, bool lowAccuracy = false) => new()
    {
        Seq = seq,
        DeviceTime = T0.AddSeconds(secondsFromT0),
        Lat = 31.01,
        Lon = 34.95 + (eastM / 94_700.0),
        HorizontalAccuracyM = accuracyM,
        ReceivedAt = T0.AddSeconds(secondsFromT0 + 1),
        LowAccuracy = lowAccuracy,
    };

    public static EventEnvelope Reports(Guid incident, Guid participation, string sourceId, params AcceptedReport[] reports) => new()
    {
        Id = Guid.NewGuid(),
        Type = "sar.telemetry.reports-accepted.v1",
        Source = "telemetry",
        Time = T0.AddMinutes(1),
        IncidentId = incident,
        StreamSeq = reports.Length == 0 ? 0 : reports.Max(r => r.Seq),
        Data = JsonSerializer.SerializeToElement(
            new ReportsAcceptedData
            {
                ParticipationId = participation,
                // Source ids are unique per device (ICD-001): derive one per participation so that tests sharing a bus never collide.
                SourceId = $"{sourceId}-{participation:N}",
                SourceType = "simulator",
                PrecisionClass = "simulated",
                Reports = reports,
            },
            ContractJson.Options),
    };

    public static async Task<long> CountAsync(string connectionString, string sql, params (string Name, object Value)[] parameters)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value);
        }

        return Convert.ToInt64(await command.ExecuteScalarAsync(), System.Globalization.CultureInfo.InvariantCulture);
    }

    public static async Task<List<DateTimeOffset>> DirtyAsync(string connectionString, Guid participation)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT bucket_start FROM dirty_buckets WHERE participation_id = @p ORDER BY bucket_start", connection);
        command.Parameters.AddWithValue("p", participation);
        var list = new List<DateTimeOffset>();
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            list.Add(new DateTimeOffset(reader.GetDateTime(0), TimeSpan.Zero));
        }

        return list;
    }

    public static async Task EventuallyAsync(Func<Task<bool>> condition, string what, int seconds = 30)
    {
        var deadline = DateTime.UtcNow.AddSeconds(seconds);
        while (DateTime.UtcNow < deadline)
        {
            if (await condition())
            {
                return;
            }

            await Task.Delay(100);
        }

        Assert.Fail($"Timed out waiting for: {what}");
    }
}
