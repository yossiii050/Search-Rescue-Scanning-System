using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Sar.Contracts;
using Sar.Messaging.Outbox;
using Sar.Telemetry.Infrastructure;
using Sar.Testing;

namespace Sar.Telemetry.Api.Tests;

/// <summary>S2-11: routine batch ingestion (ICD-001 section 2).</summary>
[Collection("infrastructure")]
public sealed class IngestionTests(InfrastructureFixture infra)
{
    private static readonly Uri BatchesUrl = new("/v1/telemetry/batches", UriKind.Relative);

    private static StringContent Json(string text) => new(text, Encoding.UTF8, "application/json");

    private static string Iso(DateTimeOffset t) => t.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture);

    private static string Report(long seq, DateTimeOffset deviceTime, double lat = 31.0107, double lon = 34.9506, double accuracy = 6.5, string extra = "") =>
        $$"""{"seq":{{seq}},"deviceTime":"{{Iso(deviceTime)}}","lat":{{lat.ToString(System.Globalization.CultureInfo.InvariantCulture)}},"lon":{{lon.ToString(System.Globalization.CultureInfo.InvariantCulture)}},"horizontalAccuracyM":{{accuracy.ToString(System.Globalization.CultureInfo.InvariantCulture)}}{{extra}}}""";

    private static string Batch(Guid participation, string[] reports, Guid? batchId = null, string sourceId = "sim-0001", string sourceType = "simulator", string precision = "simulated") =>
        $$"""{"batchId":"{{batchId ?? Guid.NewGuid()}}","participationId":"{{participation}}","sourceId":"{{sourceId}}","sourceType":"{{sourceType}}","precisionClass":"{{precision}}","sentAt":"{{Iso(TestEvents.Now())}}","reports":[{{string.Join(',', reports)}}]}""";

    private static HttpClient Client(TelemetryFactory factory, string? principal)
    {
        var client = factory.CreateClient();
        if (principal is not null)
        {
            client.DefaultRequestHeaders.Add("X-Dev-Principal", principal);
        }

        return client;
    }

    private static async Task<JsonElement> ResultOf(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task<List<JsonElement>> OutboxEventsAsync(TelemetryFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TelemetryDbContext>();
        return [.. (await db.Set<OutboxMessage>().OrderBy(m => m.Seq).Select(m => m.Payload).ToListAsync()).Select(p => JsonDocument.Parse(p).RootElement.Clone())];
    }

    private static async Task<List<ReportRow>> StoredAsync(TelemetryFactory factory, Guid participation)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TelemetryDbContext>();
        return await db.Reports.AsNoTracking().Where(r => r.ParticipationId == participation).OrderBy(r => r.Seq).ToListAsync();
    }

    [Fact]
    public async Task Simulator_uploads_a_batch_and_gets_the_result_after_the_data_and_its_event_are_committed()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        // Settings unlike Sar:Telemetry:Defaults, so the downlink config shows it came from the incident (OQ-155).
        var settings = new IncidentTelemetrySettings
        {
            SamplingIntervalSec = 3,
            UploadIntervalSec = 7,
            NoCommsAfterSec = 15,
            LostContactAfterSec = 600,
            LowAccuracyThresholdM = 25,
            LowBatteryPct = 30,
            CriticalBatteryPct = 15,
        };
        var (incident, participation) = await TestEvents.SeedScanningAsync(factory, settings: settings);
        var now = TestEvents.Now();
        using var client = Client(factory, "simulator");

        using var response = await client.PostAsync(BatchesUrl, Json(Batch(participation, [Report(0, now.AddMinutes(-2)), Report(1, now.AddMinutes(-1), extra: ",\"batteryPct\":74,\"speedMps\":1.2")])));
        var text = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var contract = ContractSchemas.Validate("location", "BatchResult", text);
        Assert.True(contract.IsValid, string.Join("; ", contract.Errors));
        var body = JsonDocument.Parse(text).RootElement;
        Assert.Equal(2, body.GetProperty("acceptedCount").GetInt32());
        Assert.Equal(0, body.GetProperty("duplicateCount").GetInt32());
        Assert.Equal(0, body.GetProperty("rejected").GetArrayLength());
        Assert.Equal("scanning", body.GetProperty("downlink").GetProperty("collection").GetProperty("mode").GetString());
        Assert.Equal(0, body.GetProperty("downlink").GetProperty("messages").GetArrayLength());
        // OQ-155: the collection config (the incident's settings) and the incident version.
        Assert.Equal(1, body.GetProperty("downlink").GetProperty("configVersion").GetInt64());
        var config = body.GetProperty("downlink").GetProperty("config");
        Assert.Equal(3, config.GetProperty("samplingIntervalSec").GetDouble());
        Assert.Equal(7, config.GetProperty("uploadIntervalSec").GetDouble());
        Assert.Equal(25, config.GetProperty("lowAccuracyThresholdM").GetDouble());
        Assert.Equal(30, config.GetProperty("lowBatteryPct").GetDouble());
        Assert.Equal(15, config.GetProperty("criticalBatteryPct").GetDouble());

        // The data is committed by the time the 200 arrives: both times are stored (FR-502 AC 3), and so is the event (outbox).
        var rows = await StoredAsync(factory, participation);
        Assert.Equal(2, rows.Count);
        Assert.All(rows, r => Assert.True(r.ReceivedAt >= now && r.DeviceTime < r.ReceivedAt));
        Assert.Equal(incident, rows[0].IncidentId);
        var events = await OutboxEventsAsync(factory);
        var evt = Assert.Single(events);
        Assert.Equal("sar.telemetry.reports-accepted.v1", evt.GetProperty("type").GetString());
        Assert.Equal("telemetry", evt.GetProperty("source").GetString());
        Assert.True(ContractSchemas.Validate("events", "EventEnvelope", evt.GetRawText()).IsValid);
        var data = ContractSchemas.Validate("events", "ReportsAcceptedData", evt.GetProperty("data").GetRawText());
        Assert.True(data.IsValid, string.Join("; ", data.Errors));
        Assert.Equal(2, evt.GetProperty("data").GetProperty("reports").GetArrayLength());
    }

    [Theory]
    [InlineData("seq")]
    [InlineData("deviceTime")]
    [InlineData("lat")]
    [InlineData("lon")]
    [InlineData("horizontalAccuracyM")]
    public async Task Report_missing_a_mandatory_field_rejects_the_batch_with_a_reason_code(string field)
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var report = JsonNode.Parse(Report(0, TestEvents.Now().AddMinutes(-1)))!.AsObject();
        report.Remove(field);
        var body = Batch(participation, [report.ToJsonString()]);
        using var client = Client(factory, "simulator");

        using var response = await client.PostAsync(BatchesUrl, Json(body)); // FR-502 AC 1

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("batch.schema-invalid", JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString());
        Assert.Empty(await StoredAsync(factory, participation));
    }

    [Theory]
    [InlineData("sourceType")]
    [InlineData("participationId")]
    [InlineData("batchId")]
    [InlineData("sourceId")]
    public async Task Batch_missing_a_header_field_is_rejected(string field)
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var batch = JsonNode.Parse(Batch(participation, [Report(0, TestEvents.Now().AddMinutes(-1))]))!.AsObject();
        batch.Remove(field);
        using var client = Client(factory, "simulator");

        using var response = await client.PostAsync(BatchesUrl, Json(batch.ToJsonString()));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Report_without_optional_fields_is_accepted_and_sub_meter_altitude_data_passes_through_unchanged()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var now = TestEvents.Now();
        using var client = Client(factory, "simulator");
        var rich = Report(1, now.AddMinutes(-1), lat: 31.01070123, lon: 34.95060456, accuracy: 0.02, extra: ",\"altitudeM\":412.345,\"altitudeReference\":\"msl\",\"verticalAccuracyM\":0.03,\"headingDeg\":271.5,\"isCharging\":true,\"positionSource\":\"fused\",\"isMockLocation\":false");

        var result = await ResultOf(await client.PostAsync(BatchesUrl, Json(Batch(participation, [Report(0, now.AddMinutes(-2)), rich], precision: "rtk"))));

        Assert.Equal(2, result.GetProperty("acceptedCount").GetInt32()); // FR-502 AC 2
        var rows = await StoredAsync(factory, participation);
        Assert.Null(rows[0].AltitudeM);
        Assert.Equal(31.01070123, rows[1].Lat);
        Assert.Equal(34.95060456, rows[1].Lon);
        Assert.Equal(0.02, rows[1].HorizontalAccuracyM); // NFR-403 AC 1
        Assert.Equal(412.345, rows[1].AltitudeM);
        Assert.Equal("msl", rows[1].AltitudeReference);
        Assert.Equal(0.03, rows[1].VerticalAccuracyM);
        Assert.Equal("rtk", rows[1].PrecisionClass);
        Assert.False(rows[1].LowAccuracy);
    }

    [Fact]
    public async Task Accuracy_worse_than_the_incident_threshold_is_flagged_low_accuracy()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var now = TestEvents.Now();
        using var client = Client(factory, "simulator");

        await ResultOf(await client.PostAsync(BatchesUrl, Json(Batch(participation, [Report(0, now.AddMinutes(-2), accuracy: 35), Report(1, now.AddMinutes(-1), accuracy: 12)]))));

        var rows = await StoredAsync(factory, participation);
        Assert.True(rows[0].LowAccuracy); // FR-512, threshold 20 m (NFR-402)
        Assert.False(rows[1].LowAccuracy);
    }

    [Fact]
    public async Task Report_delivered_twice_is_stored_once_in_the_same_batch_and_across_batches_and_out_of_order_reports_are_accepted()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var now = TestEvents.Now();
        using var client = Client(factory, "simulator");

        var first = await ResultOf(await client.PostAsync(BatchesUrl, Json(Batch(participation, [Report(5, now.AddMinutes(-1)), Report(5, now.AddMinutes(-1)), Report(3, now.AddMinutes(-3))]))));
        var second = await ResultOf(await client.PostAsync(BatchesUrl, Json(Batch(participation, [Report(5, now.AddMinutes(-1)), Report(4, now.AddMinutes(-2))])))); // new batch id

        Assert.Equal(2, first.GetProperty("acceptedCount").GetInt32());
        Assert.Equal(1, first.GetProperty("duplicateCount").GetInt32());
        Assert.Equal(1, second.GetProperty("acceptedCount").GetInt32()); // FR-506 AC 1: a report delivered twice is stored once
        Assert.Equal(1, second.GetProperty("duplicateCount").GetInt32());
        Assert.Equal([3L, 4L, 5L], (await StoredAsync(factory, participation)).Select(r => r.Seq));
        Assert.Equal(2, (await OutboxEventsAsync(factory)).Count); // the duplicate-only part produced no extra report in the events
    }

    [Fact]
    public async Task Same_seq_of_another_source_is_not_a_duplicate()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var now = TestEvents.Now();
        using var client = Client(factory, "simulator");

        await ResultOf(await client.PostAsync(BatchesUrl, Json(Batch(participation, [Report(1, now.AddMinutes(-1))], sourceId: "source-a"))));
        var other = await ResultOf(await client.PostAsync(BatchesUrl, Json(Batch(participation, [Report(1, now.AddMinutes(-1))], sourceId: "source-b"))));

        Assert.Equal(1, other.GetProperty("acceptedCount").GetInt32());
    }

    [Fact]
    public async Task Repeated_batch_id_returns_the_original_result_and_stores_and_publishes_nothing_more()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var now = TestEvents.Now();
        using var client = Client(factory, "simulator");
        var batchId = Guid.NewGuid();
        var body = Batch(participation, [Report(0, now.AddMinutes(-2)), Report(1, now.AddMinutes(-1))], batchId);

        using var first = await client.PostAsync(BatchesUrl, Json(body));
        var firstText = await first.Content.ReadAsStringAsync();
        // The participation stops scanning in between: the original result must not change (the downlink of the original answer is kept).
        await TestEvents.ProjectAsync(factory, TestEvents.Participation(await IncidentOf(factory, participation), participation, "paused", [new CollectionWindow { From = now.AddMinutes(-10), To = now }], version: 2));
        using var second = await client.PostAsync(BatchesUrl, Json(body));
        var secondText = await second.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        Assert.Equal(firstText, secondText);
        Assert.Equal(2, (await StoredAsync(factory, participation)).Count);
        Assert.Single(await OutboxEventsAsync(factory));
    }

    [Fact]
    public async Task Batch_id_of_another_participation_is_a_conflict_and_leaks_nothing()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, first) = await TestEvents.SeedScanningAsync(factory);
        var (_, second) = await TestEvents.SeedScanningAsync(factory);
        var now = TestEvents.Now();
        using var client = Client(factory, "simulator");
        var batchId = Guid.NewGuid();
        await ResultOf(await client.PostAsync(BatchesUrl, Json(Batch(first, [Report(0, now.AddMinutes(-1))], batchId, sourceId: "a"))));

        using var clash = await client.PostAsync(BatchesUrl, Json(Batch(second, [Report(0, now.AddMinutes(-1))], batchId, sourceId: "b")));
        var text = await clash.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.Conflict, clash.StatusCode);
        Assert.Equal("batch.id-conflict", JsonDocument.Parse(text).RootElement.GetProperty("reasonCode").GetString());
        Assert.DoesNotContain("acceptedCount", text, StringComparison.Ordinal);
        Assert.Empty(await StoredAsync(factory, second));
    }

    [Fact]
    public async Task Concurrent_uploads_of_the_same_batch_store_it_once_and_agree_on_the_result()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var now = TestEvents.Now();
        var body = Batch(participation, [Report(0, now.AddMinutes(-2)), Report(1, now.AddMinutes(-1))], Guid.NewGuid());

        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(async _ =>
        {
            using var client = Client(factory, "simulator");
            using var response = await client.PostAsync(BatchesUrl, Json(body));
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return await response.Content.ReadAsStringAsync();
        }));

        Assert.Single(results.Distinct());
        Assert.Equal(2, (await StoredAsync(factory, participation)).Count);
        Assert.Single(await OutboxEventsAsync(factory));
    }

    [Fact]
    public async Task Concurrent_batches_with_overlapping_seqs_store_each_report_once()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var now = TestEvents.Now();

        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(async i =>
        {
            using var client = Client(factory, "simulator");
            using var response = await client.PostAsync(BatchesUrl, Json(Batch(participation, [.. Enumerable.Range(0, 8).Select(n => Report(n, now.AddMinutes(-3).AddSeconds(n)))], Guid.NewGuid())));
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("acceptedCount").GetInt32();
        }));

        Assert.Equal(8, results.Sum()); // every report was accepted by exactly one of the batches
        Assert.Equal(Enumerable.Range(0, 8).Select(n => (long)n), (await StoredAsync(factory, participation)).Select(r => r.Seq));
    }

    [Fact]
    public async Task Body_over_the_size_limit_is_413_also_when_it_is_gzip_compressed()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        using var client = Client(factory, "simulator");
        var huge = Batch(participation, [Report(0, TestEvents.Now().AddMinutes(-1), extra: ",\"padding\":\"" + new string('x', 3_000_000) + "\"")]);

        using var plain = await client.PostAsync(BatchesUrl, Json(huge));
        using var buffer = new MemoryStream();
        await using (var gzip = new GZipStream(buffer, CompressionLevel.SmallestSize, leaveOpen: true))
        {
            await gzip.WriteAsync(Encoding.UTF8.GetBytes(huge));
        }

        using var content = new ByteArrayContent(buffer.ToArray());
        content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/json");
        content.Headers.ContentEncoding.Add("gzip");
        using var compressed = await client.PostAsync(BatchesUrl, content);

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, plain.StatusCode);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, compressed.StatusCode); // the decompressed size is bounded too
        Assert.Empty(await StoredAsync(factory, participation));
    }

    private static async Task<Guid> IncidentOf(TelemetryFactory factory, Guid participation)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        return (await scope.ServiceProvider.GetRequiredService<TelemetryDbContext>().Participations.AsNoTracking().SingleAsync(p => p.Id == participation)).IncidentId;
    }

    [Fact]
    public async Task Reports_outside_the_collection_windows_and_after_the_end_are_rejected_individually_while_buffered_ones_before_the_end_are_accepted()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        var now = TestEvents.Now();
        var end = now.AddMinutes(-5);
        // Scanned from -30 to -20 min, paused until -15, scanned again until check-out at -5 min.
        await TestEvents.ProjectAsync(
            factory,
            TestEvents.Incident(incident),
            TestEvents.Participation(
                incident,
                participation,
                "checked-out",
                [new CollectionWindow { From = now.AddMinutes(-30), To = now.AddMinutes(-20) }, new CollectionWindow { From = now.AddMinutes(-15), To = end }],
                endedAt: end,
                version: 4));
        using var client = Client(factory, "simulator");

        var result = await ResultOf(await client.PostAsync(BatchesUrl, Json(Batch(
            participation,
            [
                Report(0, now.AddMinutes(-25)), // inside the first window: accepted
                Report(1, now.AddMinutes(-17)), // while paused: outside any window
                Report(2, now.AddMinutes(-10)), // inside the second window, a buffered report from before the end: accepted (FR-516 AC 2)
                Report(3, now.AddMinutes(-1)), // after check-out: rejected (FR-516 AC 1)
                Report(4, now.AddMinutes(-40)), // before the first window
            ]))));

        Assert.Equal(2, result.GetProperty("acceptedCount").GetInt32());
        var rejected = result.GetProperty("rejected").EnumerateArray().ToDictionary(r => r.GetProperty("seq").GetInt64(), r => r.GetProperty("reasonCode").GetString());
        Assert.Equal("report.outside-collection-window", rejected[1]);
        Assert.Equal("report.after-participation-end", rejected[3]);
        Assert.Equal("report.outside-collection-window", rejected[4]);
        Assert.Equal([0L, 2L], (await StoredAsync(factory, participation)).Select(r => r.Seq));
        Assert.Equal("stop", result.GetProperty("downlink").GetProperty("collection").GetProperty("mode").GetString());
        Assert.True(ContractSchemas.Validate("location", "BatchResult", result.GetRawText()).IsValid);
    }

    [Fact]
    public async Task Future_device_time_and_reports_after_the_incident_closed_are_rejected_with_their_reason_codes()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        var now = TestEvents.Now();
        await TestEvents.ProjectAsync(
            factory,
            TestEvents.Incident(incident, closedAt: now.AddMinutes(-3)),
            TestEvents.Participation(incident, participation, "scanning", [new CollectionWindow { From = now.AddMinutes(-30) }]));
        using var client = Client(factory, "simulator");

        var result = await ResultOf(await client.PostAsync(BatchesUrl, Json(Batch(
            participation,
            [Report(0, now.AddMinutes(-10)), Report(1, now.AddMinutes(-1)), Report(2, now.AddHours(1))]))));

        var rejected = result.GetProperty("rejected").EnumerateArray().ToDictionary(r => r.GetProperty("seq").GetInt64(), r => r.GetProperty("reasonCode").GetString());
        Assert.Equal(1, result.GetProperty("acceptedCount").GetInt32());
        Assert.Equal("report.after-incident-close", rejected[1]);
        Assert.Equal("report.future-time", rejected[2]);
    }

    [Fact]
    public async Task Lenient_time_input_is_stored_and_published_in_the_strict_form()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var t = TestEvents.Now() - TimeSpan.FromMinutes(2);
        var lenient = t.ToOffset(TimeSpan.FromHours(2)).ToString("yyyy-MM-dd'T'HH:mm:ss.fffffffzzz", System.Globalization.CultureInfo.InvariantCulture);
        var sentLenient = TestEvents.Now().ToOffset(TimeSpan.FromHours(-3)).ToString("yyyy-MM-dd'T'HH:mm:ss.fffffffzzz", System.Globalization.CultureInfo.InvariantCulture); // lenient too, and close to the server clock: no skew flag
        var body = $$"""{"batchId":"{{Guid.NewGuid()}}","participationId":"{{participation}}","sourceId":"sim-0001","sourceType":"simulator","precisionClass":"simulated","sentAt":"{{sentLenient}}","reports":[{"seq":0,"deviceTime":"{{lenient}}","lat":31.01,"lon":34.95,"horizontalAccuracyM":5}]}""";
        using var client = Client(factory, "simulator");

        await ResultOf(await client.PostAsync(BatchesUrl, Json(body)));

        Assert.Equal(t, (await StoredAsync(factory, participation)).Single().DeviceTime);
        var published = (await OutboxEventsAsync(factory)).Single(e => e.GetProperty("type").GetString() == "sar.telemetry.reports-accepted.v1").GetProperty("data").GetProperty("reports")[0].GetProperty("deviceTime").GetString();
        Assert.Equal(Iso(t), published);
    }

    [Fact]
    public async Task Gzip_compressed_body_is_accepted()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var json = Batch(participation, [Report(0, TestEvents.Now().AddMinutes(-1))]);
        using var buffer = new MemoryStream();
        await using (var gzip = new GZipStream(buffer, CompressionLevel.Fastest, leaveOpen: true))
        {
            await gzip.WriteAsync(Encoding.UTF8.GetBytes(json));
        }

        using var content = new ByteArrayContent(buffer.ToArray());
        content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/json");
        content.Headers.ContentEncoding.Add("gzip");
        using var client = Client(factory, "simulator");

        using var response = await client.PostAsync(BatchesUrl, content);

        Assert.Equal(1, (await ResultOf(response)).GetProperty("acceptedCount").GetInt32());
    }

    [Fact]
    public async Task Oversized_and_malformed_requests_are_rejected_with_reason_codes_and_nothing_is_stored()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        var now = TestEvents.Now();
        using var client = Client(factory, "simulator");
        var tooMany = Enumerable.Range(0, 501).Select(i => Report(i, now.AddMinutes(-1))).ToArray();

        using var large = await client.PostAsync(BatchesUrl, Json(Batch(participation, tooMany)));
        using var malformed = await client.PostAsync(BatchesUrl, Json("{ not json"));
        using var empty = await client.PostAsync(BatchesUrl, Json(Batch(participation, [])));
        using var notObject = await client.PostAsync(BatchesUrl, Json("[1,2]"));

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, large.StatusCode);
        Assert.Equal("batch.too-large", JsonDocument.Parse(await large.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode); // 1 to 500 reports
        Assert.Equal(HttpStatusCode.BadRequest, notObject.StatusCode);
        Assert.Empty(await StoredAsync(factory, participation));
    }

    [Fact]
    public async Task Ingestion_works_while_nats_is_down_and_the_event_waits_in_the_outbox()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra, natsUrl: "nats://127.0.0.1:1");
        var (_, participation) = await TestEvents.SeedScanningAsync(factory);
        using var client = Client(factory, "simulator");

        var result = await ResultOf(await client.PostAsync(BatchesUrl, Json(Batch(participation, [Report(0, TestEvents.Now().AddMinutes(-1))]))));

        Assert.Equal(1, result.GetProperty("acceptedCount").GetInt32()); // NFR-803
        Assert.Single(await OutboxEventsAsync(factory));
    }

    [Fact]
    public async Task Phone_shaped_and_simulator_shaped_batches_with_identical_reports_produce_identical_stored_data_and_events()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var incident = Guid.NewGuid();
        var simulated = Guid.NewGuid();
        var phone = Guid.NewGuid();
        var now = TestEvents.Now();
        var windows = new[] { new CollectionWindow { From = now.AddMinutes(-10) } };
        await TestEvents.ProjectAsync(
            factory,
            TestEvents.Incident(incident),
            TestEvents.Participation(incident, simulated, "scanning", windows, simulated: true),
            TestEvents.Participation(incident, phone, "scanning", windows, simulated: false, userId: TestEvents.OwnerId));
        string[] reports = [Report(0, now.AddMinutes(-3), extra: ",\"batteryPct\":80,\"altitudeM\":10.5,\"altitudeReference\":\"msl\""), Report(1, now.AddMinutes(-2), accuracy: 30), Report(2, now.AddMinutes(-1))];

        using var simulator = Client(factory, "simulator");
        using var owner = Client(factory, TestEvents.OwnerId.ToString());
        await ResultOf(await simulator.PostAsync(BatchesUrl, Json(Batch(simulated, reports, sourceId: "sim-0001", sourceType: "simulator", precision: "simulated"))));
        await ResultOf(await owner.PostAsync(BatchesUrl, Json(Batch(phone, reports, sourceId: "phone-a1b2c3", sourceType: "phone", precision: "consumer-gnss"))));

        // FR-501 AC 2: identical reports give identical stored data and events apart from the identity and type of the source.
        static object Stored(ReportRow r) => new { r.Seq, r.DeviceTime, r.Lat, r.Lon, r.HorizontalAccuracyM, r.AltitudeM, r.AltitudeReference, r.BatteryPct, r.LowAccuracy };
        Assert.Equal((await StoredAsync(factory, simulated)).Select(Stored), (await StoredAsync(factory, phone)).Select(Stored));
        var events = await OutboxEventsAsync(factory);
        Assert.Equal(2, events.Count);
        static string Reports(JsonElement e) => string.Join('|', e.GetProperty("data").GetProperty("reports").EnumerateArray().Select(r => string.Join(',', r.EnumerateObject().Where(p => p.Name != "receivedAt").Select(p => $"{p.Name}={p.Value}"))));
        Assert.Equal(Reports(events[0]), Reports(events[1]));
        Assert.Equal("simulator", events[0].GetProperty("data").GetProperty("sourceType").GetString());
        Assert.Equal("phone", events[1].GetProperty("data").GetProperty("sourceType").GetString());
    }

    [Fact]
    public async Task Authorization_follows_ownership_for_real_participations_and_the_exercise_scope_for_simulated_ones()
    {
        await using var factory = await TelemetryFactory.CreateAsync(infra);
        var (_, realParticipation) = await TestEvents.SeedScanningAsync(factory, simulated: false, userId: TestEvents.OwnerId);
        var (_, simulated) = await TestEvents.SeedScanningAsync(factory);
        var (_, simulatedInReal) = await TestEvents.SeedScanningAsync(factory, mode: "real");
        var now = TestEvents.Now().AddMinutes(-1);
        string Body(Guid p) => Batch(p, [Report(0, now)], sourceId: $"s-{p:N}"[..30]);

        async Task<(HttpStatusCode Status, string? Reason)> Send(string? principal, Guid participation)
        {
            using var client = Client(factory, principal);
            using var response = await client.PostAsync(BatchesUrl, Json(Body(participation)));
            var reason = response.Content.Headers.ContentType?.MediaType == "application/problem+json"
                ? JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString()
                : null;
            return (response.StatusCode, reason);
        }

        Assert.Equal(HttpStatusCode.OK, (await Send(TestEvents.OwnerId.ToString(), realParticipation)).Status); // the owner uploads for its participation
        Assert.Equal((HttpStatusCode.Forbidden, "participation.not-owned"), await Send(TestEvents.StrangerId.ToString(), realParticipation));
        Assert.Equal((HttpStatusCode.Forbidden, "auth.capability-missing"), await Send("simulator", realParticipation)); // the simulator never uploads for a real participation
        Assert.Equal(HttpStatusCode.OK, (await Send("simulator", simulated)).Status);
        Assert.Equal((HttpStatusCode.Forbidden, "auth.capability-missing"), await Send(TestEvents.OwnerId.ToString(), simulated)); // a user cannot upload for a simulated one
        Assert.Equal((HttpStatusCode.Forbidden, "auth.capability-missing"), await Send("simulator", simulatedInReal)); // simulation only in Exercise incidents
        Assert.Equal((HttpStatusCode.Forbidden, "auth.capability-missing"), await Send("viewer", simulated));
        Assert.Equal((HttpStatusCode.Unauthorized, "auth.unauthenticated"), await Send(null, simulated));
        Assert.Equal((HttpStatusCode.NotFound, "participation.not-found"), await Send("simulator", Guid.NewGuid()));
    }
}
