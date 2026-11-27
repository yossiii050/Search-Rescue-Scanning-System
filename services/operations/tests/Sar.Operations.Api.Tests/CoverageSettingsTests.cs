using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Npgsql;
using Sar.Contracts;
using Sar.Messaging;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Api.Tests;

/// <summary>S3-02 (#89): coverage settings with history, ranges, concurrency, and events (ICD-004 sections 1.2, 1.6, 2.2; FR-612, NFR-402).</summary>
[Collection("infrastructure")]
public sealed class CoverageSettingsTests(InfrastructureFixture infra)
{
    private static readonly Uri Incidents = new("/v1/incidents", UriKind.Relative);

    private static StringContent Json(string text) => new(text, Encoding.UTF8, "application/json");

    private static string Open(string? coverageSettings = null) =>
        $$"""{"name":"Exercise Negev 1","primaryReferencePoint":{"lat":31.01,"lon":34.95}{{(coverageSettings is null ? string.Empty : $",\"coverageSettings\":{coverageSettings}")}}}""";

    private static Uri SettingsUri(Guid id) => new($"/v1/incidents/{id:D}/coverage-settings", UriKind.Relative);

    private static async Task<JsonElement> ReadAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    private static async Task<Guid> OpenIncidentAsync(HttpClient client, string? coverageSettings = null)
    {
        using var response = await client.PostAsync(Incidents, Json(Open(coverageSettings)));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await ReadAsync(response)).GetProperty("incidentId").GetGuid();
    }

    private static Task<HttpResponseMessage> PutAsync(HttpClient client, Guid id, string settings, long expectedVersion) =>
        client.PutAsync(SettingsUri(id), Json($$"""{"settings":{{settings}},"expectedVersion":{{expectedVersion}}}"""));

    private static async Task<long> VersionAsync(HttpClient client, Guid id)
    {
        using var response = await client.GetAsync(new Uri($"/v1/c2/incidents/{id:D}/operations-snapshot", UriKind.Relative));
        return (await ReadAsync(response)).GetProperty("incident").GetProperty("version").GetInt64();
    }

    /// <summary>Collects the incident-updated events of the bus until the test ends.</summary>
    private sealed class EventListener : IAsyncDisposable
    {
        private readonly NatsEventBus _bus;
        private readonly CancellationTokenSource _cts = new();
        private readonly Task _consumer;
        private readonly Channel<EventEnvelope> _received = Channel.CreateUnbounded<EventEnvelope>();

        private EventListener(NatsEventBus bus, string durable)
        {
            _bus = bus;
            _consumer = Task.Run(() => bus.ConsumeAsync(
                new EventConsumerOptions("OPERATIONS", durable, ["sar.operations.incident-updated.*"]),
                (e, _) =>
                {
                    _received.Writer.TryWrite(e);
                    return ValueTask.CompletedTask;
                },
                _cts.Token));
        }

        public static async Task<EventListener> StartAsync(InfrastructureFixture infra)
        {
            var bus = new NatsEventBus(Options.Create(new MessagingOptions { Url = infra.NatsUrl }), NullLogger<NatsEventBus>.Instance);
            await bus.EnsureStreamsAsync([StreamDefinition.Operations]);
            return new EventListener(bus, "ops-settings-" + Guid.NewGuid().ToString("N")[..8]);
        }

        /// <summary>The next event of the incident whose stream sequence is <paramref name="seq"/>. The opening takes sequences 1 to 3 (the incident, its primary reference point, its log entry); every later change takes two (its event and its log entry), so the k-th incident event is sequence 2k (ICD-004 section 3).</summary>
        public async Task<EventEnvelope> NextAsync(Guid incidentId, long seq)
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            while (true)
            {
                var e = await _received.Reader.ReadAsync(timeout.Token);
                if (e.IncidentId == incidentId && e.StreamSeq == seq)
                {
                    return e;
                }
            }
        }

        public async ValueTask DisposeAsync()
        {
            await _cts.CancelAsync();
            try
            {
                await _consumer;
            }
            catch (OperationCanceledException)
            {
                // stopped
            }

            await _bus.DisposeAsync();
            _cts.Dispose();
        }
    }

    private static IncidentUpdatedData Data(EventEnvelope e)
    {
        var validation = ContractSchemas.Validate("operations", "IncidentUpdatedData", e.Data.GetRawText());
        Assert.True(validation.IsValid, string.Join("; ", validation.Errors));
        // The telemetry read model deserializes the same generated type (ICD-004 section 2.2): the new optional member must not break it.
        return JsonSerializer.Deserialize<IncidentUpdatedData>(e.Data.GetRawText(), ContractJson.Options)!;
    }

    // ---- opening with settings (ICD-004 section 1.2) ----

    [Fact]
    public async Task Opening_without_settings_starts_the_history_with_the_deployment_defaults_at_opened_at()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        await using var events = await EventListener.StartAsync(infra);
        using var client = factory.ClientFor("ic");

        var id = await OpenIncidentAsync(client);

        var data = Data(await events.NextAsync(id, 1));
        var entry = Assert.Single(data.CoverageSettingsHistory!);
        Assert.Equal(data.OpenedAt, entry.EffectiveFrom);
        Assert.Equal((20, 50, 10, 150, 120, 100), (entry.SweepWidthM, entry.RejectionAccuracyM, entry.OnFootSpeedThresholdKmh, entry.MaxPlausibleSpeedKmh, entry.GapTimeSec, entry.GapDistanceM));
    }

    [Fact]
    public async Task Opening_with_initial_settings_overrides_only_the_given_fields()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        await using var events = await EventListener.StartAsync(infra);
        using var client = factory.ClientFor("ic");

        var id = await OpenIncidentAsync(client, """{"sweepWidthM":30,"gapTimeSec":60}""");

        var entry = Assert.Single(Data(await events.NextAsync(id, 1)).CoverageSettingsHistory!);
        Assert.Equal((30, 50, 10, 150, 60, 100), (entry.SweepWidthM, entry.RejectionAccuracyM, entry.OnFootSpeedThresholdKmh, entry.MaxPlausibleSpeedKmh, entry.GapTimeSec, entry.GapDistanceM));
    }

    [Fact]
    public async Task Opening_with_an_out_of_range_setting_is_rejected_with_the_field_and_creates_nothing()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");

        using var response = await client.PostAsync(Incidents, Json(Open("""{"sweepWidthM":1000}""")));

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        var problem = await ReadAsync(response);
        Assert.Equal("settings.out-of-range", problem.GetProperty("reasonCode").GetString());
        Assert.Equal("sweepWidthM", problem.GetProperty("data").GetProperty("field").GetString());
    }

    // ---- AC 1: ranges and cross-field rules (FR-612 AC 2) ----

    [Theory]
    [InlineData("""{"sweepWidthM":1.9}""", "sweepWidthM")]
    [InlineData("""{"sweepWidthM":200.1}""", "sweepWidthM")]
    [InlineData("""{"sweepWidthM":-5}""", "sweepWidthM")]
    [InlineData("""{"rejectionAccuracyM":4}""", "rejectionAccuracyM")]
    [InlineData("""{"rejectionAccuracyM":501}""", "rejectionAccuracyM")]
    [InlineData("""{"rejectionAccuracyM":20}""", "rejectionAccuracyM")] // not above the low-accuracy threshold (20)
    [InlineData("""{"onFootSpeedThresholdKmh":1}""", "onFootSpeedThresholdKmh")]
    [InlineData("""{"onFootSpeedThresholdKmh":51}""", "onFootSpeedThresholdKmh")]
    [InlineData("""{"maxPlausibleSpeedKmh":19}""", "maxPlausibleSpeedKmh")]
    [InlineData("""{"maxPlausibleSpeedKmh":10}""", "maxPlausibleSpeedKmh")] // not above the on-foot speed (10)
    [InlineData("""{"onFootSpeedThresholdKmh":50,"maxPlausibleSpeedKmh":40}""", "maxPlausibleSpeedKmh")]
    [InlineData("""{"gapTimeSec":9}""", "gapTimeSec")]
    [InlineData("""{"gapTimeSec":3601}""", "gapTimeSec")]
    [InlineData("""{"gapDistanceM":4}""", "gapDistanceM")]
    [InlineData("""{"gapDistanceM":5001}""", "gapDistanceM")]
    public async Task A_value_outside_its_range_or_breaking_a_cross_field_rule_is_rejected_with_the_field(string settings, string field)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(client);

        using var response = await PutAsync(client, id, settings, 1);

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        var problem = await ReadAsync(response);
        Assert.Equal("settings.out-of-range", problem.GetProperty("reasonCode").GetString());
        Assert.Equal(field, problem.GetProperty("data").GetProperty("field").GetString());
        Assert.Equal(1, await VersionAsync(client, id)); // nothing changed
    }

    [Theory]
    [InlineData("""{"sweepWidthM":2}""")]
    [InlineData("""{"sweepWidthM":200}""")]
    [InlineData("""{"rejectionAccuracyM":21}""")]
    [InlineData("""{"onFootSpeedThresholdKmh":50,"maxPlausibleSpeedKmh":51}""")]
    public async Task Values_exactly_at_a_limit_and_valid_cross_field_pairs_are_accepted(string settings)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(client);

        using var response = await PutAsync(client, id, settings, 1);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    // ---- AC 2: append-only history ----

    [Fact]
    public async Task A_change_appends_a_history_entry_and_never_edits_an_earlier_one()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        await using var events = await EventListener.StartAsync(infra);
        using var client = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(client);

        using var first = await PutAsync(client, id, """{"sweepWidthM":40}""", 1);
        using var second = await PutAsync(client, id, """{"gapTimeSec":60}""", 2);

        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal(2, (await ReadAsync(first)).GetProperty("version").GetInt64());
        Assert.Equal(3, (await ReadAsync(second)).GetProperty("version").GetInt64());

        var h1 = Data(await events.NextAsync(id, 1)).CoverageSettingsHistory!;
        var h2 = Data(await events.NextAsync(id, 4)).CoverageSettingsHistory!;
        var h3 = Data(await events.NextAsync(id, 6)).CoverageSettingsHistory!;

        Assert.Equal([1, 2, 3], new[] { h1.Count, h2.Count, h3.Count });
        Assert.Equal(h1[0], h2[0]);
        Assert.Equal(h2[0], h3[0]);
        Assert.Equal(h2[1], h3[1]); // earlier entries are never edited
        Assert.True(h3[0].EffectiveFrom < h3[1].EffectiveFrom && h3[1].EffectiveFrom < h3[2].EffectiveFrom);
        Assert.Equal(40, h3[1].SweepWidthM);
        Assert.Equal(20, h3[0].SweepWidthM); // the old width stays on the old entry (FR-612 AC 1)
    }

    // ---- AC 5: takes effect without a restart; absent fields keep their value ----

    [Fact]
    public async Task A_change_takes_effect_in_the_running_service_and_absent_fields_keep_their_current_value()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        await using var events = await EventListener.StartAsync(infra);
        using var client = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(client);

        using var first = await PutAsync(client, id, """{"sweepWidthM":40}""", 1);
        using var second = await PutAsync(client, id, """{"gapDistanceM":250}""", 2);

        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        Assert.Equal(3, await VersionAsync(client, id));
        var latest = Data(await events.NextAsync(id, 6)).CoverageSettingsHistory![^1];
        Assert.Equal((40, 250), (latest.SweepWidthM, latest.GapDistanceM)); // the second change kept the first one's width
    }

    [Fact]
    public async Task An_empty_settings_object_still_appends_an_entry_with_the_current_values()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        await using var events = await EventListener.StartAsync(infra);
        using var client = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(client);

        using var response = await PutAsync(client, id, "{}", 1);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var history = Data(await events.NextAsync(id, 4)).CoverageSettingsHistory!;
        Assert.Equal(2, history.Count);
        Assert.Equal(history[0].SweepWidthM, history[1].SweepWidthM);
    }

    [Fact]
    public async Task An_incident_stored_before_the_history_existed_reads_as_the_defaults_at_opened_at()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        await using var events = await EventListener.StartAsync(infra);
        using var client = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(client);
        await using (var connection = new NpgsqlConnection(factory.ConnectionString))
        {
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand("UPDATE incident.incidents SET coverage_settings_history = '[]'::jsonb WHERE id = @id", connection);
            command.Parameters.AddWithValue("id", id);
            await command.ExecuteNonQueryAsync();
        }

        using var response = await PutAsync(client, id, """{"sweepWidthM":30}""", 1);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var data = Data(await events.NextAsync(id, 4));
        Assert.Equal(2, data.CoverageSettingsHistory!.Count);
        Assert.Equal(data.OpenedAt, data.CoverageSettingsHistory[0].EffectiveFrom);
        Assert.Equal(20, data.CoverageSettingsHistory[0].SweepWidthM);
        Assert.Equal(30, data.CoverageSettingsHistory[1].SweepWidthM);
    }

    // ---- AC 3: optimistic concurrency ----

    [Fact]
    public async Task A_stale_expected_version_is_a_409_that_says_what_changed_by_whom_and_when()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(client);
        using var change = await PutAsync(client, id, """{"sweepWidthM":40}""", 1);
        Assert.Equal(HttpStatusCode.OK, change.StatusCode);

        using var stale = await PutAsync(client, id, """{"sweepWidthM":50}""", 1);

        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var problem = await ReadAsync(stale);
        Assert.Equal("concurrency.version-conflict", problem.GetProperty("reasonCode").GetString());
        var data = problem.GetProperty("data");
        Assert.Equal(2, data.GetProperty("currentVersion").GetInt64());
        Assert.Equal("dev:ic", data.GetProperty("changedBy").GetString());
        Assert.True(data.TryGetProperty("changedAt", out _));
        Assert.Equal(2, await VersionAsync(client, id)); // the stale write changed nothing
    }

    [Fact]
    public async Task Two_concurrent_changes_with_the_same_version_let_exactly_one_win()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        await using var events = await EventListener.StartAsync(infra);
        using var client = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(client);

        var responses = await Task.WhenAll(Enumerable.Range(0, 4).Select(i => PutAsync(client, id, $$"""{"sweepWidthM":{{30 + i}}}""", 1)));

        Assert.Equal(1, responses.Count(r => r.StatusCode == HttpStatusCode.OK));
        Assert.Equal(3, responses.Count(r => r.StatusCode == HttpStatusCode.Conflict));
        Assert.Equal(2, await VersionAsync(client, id));

        // The losers rolled back their sequence numbers and wrote no event: the next change is exactly sequence 3.
        using var next = await PutAsync(client, id, """{"gapTimeSec":90}""", 2);
        Assert.Equal(HttpStatusCode.OK, next.StatusCode);
        var third = Data(await events.NextAsync(id, 6));
        Assert.Equal(3, third.CoverageSettingsHistory!.Count);
    }

    [Fact]
    public async Task A_version_conflict_takes_precedence_over_a_range_violation()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(client);

        using var response = await PutAsync(client, id, """{"sweepWidthM":1000}""", 5);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
    }

    [Fact]
    public async Task A_closed_incident_cannot_change_its_settings()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(client);
        await using (var connection = new NpgsqlConnection(factory.ConnectionString))
        {
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand("UPDATE incident.incidents SET state = 'closed' WHERE id = @id", connection);
            command.Parameters.AddWithValue("id", id);
            await command.ExecuteNonQueryAsync();
        }

        using var response = await PutAsync(client, id, """{"sweepWidthM":40}""", 1);

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal("incident.not-open", (await ReadAsync(response)).GetProperty("reasonCode").GetString());
    }

    // ---- AC 4: events validate; the C2 summary is unchanged ----

    [Fact]
    public async Task The_updated_event_validates_against_the_contract_and_the_response_is_the_updated_summary()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        await using var events = await EventListener.StartAsync(infra);
        using var client = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(client);

        using var response = await PutAsync(client, id, """{"sweepWidthM":40}""", 1);

        var summary = await ReadAsync(response);
        Assert.True(ContractSchemas.Validate("c2", "IncidentSummary", summary.GetRawText()).IsValid);
        Assert.Equal(2, summary.GetProperty("version").GetInt64());
        var envelope = await events.NextAsync(id, 4);
        Assert.Equal("sar.operations.incident-updated.v1", envelope.Type);
        var data = Data(envelope);
        Assert.Equal(2, data.Incident.Version);
        Assert.Equal(15, data.Settings.NoCommsAfterSec); // the telemetry settings travel unchanged
    }

    // ---- authorization, lookup, malformed requests ----

    [Fact]
    public async Task Without_a_principal_the_call_is_401_and_without_the_capability_it_is_403()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var owner = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(owner);

        using var anonymous = factory.ClientFor(null);
        using var casual = factory.ClientFor("casual");

        using var unauthenticated = await PutAsync(anonymous, id, """{"sweepWidthM":40}""", 1);
        using var forbidden = await PutAsync(casual, id, """{"sweepWidthM":40}""", 1);

        Assert.Equal(HttpStatusCode.Unauthorized, unauthenticated.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        Assert.Equal(1, await VersionAsync(owner, id));
    }

    [Theory]
    [InlineData("viewer")]
    [InlineData("controller")]
    public async Task Operators_and_the_exercise_controller_may_change_settings_of_an_exercise_incident(string principal)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var owner = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(owner);
        using var client = factory.ClientFor(principal);

        using var response = await PutAsync(client, id, """{"sweepWidthM":40}""", 1);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task An_unknown_incident_is_404_and_a_malformed_body_is_400()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(client);

        using var unknown = await PutAsync(client, Guid.NewGuid(), """{"sweepWidthM":40}""", 1);
        using var missingVersion = await client.PutAsync(SettingsUri(id), Json("""{"settings":{"sweepWidthM":40}}"""));
        using var notJson = await client.PutAsync(SettingsUri(id), Json("not json"));
        using var wrongType = await client.PutAsync(SettingsUri(id), Json("""{"settings":{"sweepWidthM":"wide"},"expectedVersion":1}"""));

        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        Assert.Equal("incident.not-found", (await ReadAsync(unknown)).GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.BadRequest, missingVersion.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, notJson.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, wrongType.StatusCode);
    }

    // ---- deployment configuration ----

    [Fact]
    public async Task A_deployment_range_is_configurable_and_applies_to_new_requests()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: new() { ["Sar:Operations:Incident:Coverage:SweepWidthM:Max"] = "30" });
        using var client = factory.ClientFor("ic");
        var id = await OpenIncidentAsync(client);

        using var ok = await PutAsync(client, id, """{"sweepWidthM":30}""", 1);
        using var tooWide = await PutAsync(client, id, """{"sweepWidthM":31}""", 2);

        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, tooWide.StatusCode);
    }

    [Fact]
    public async Task Defaults_outside_their_own_range_fail_startup_naming_the_key()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: new() { ["Sar:Operations:Incident:Coverage:SweepWidthM:Default"] = "500" });

        var error = Assert.Throws<OptionsValidationException>(() => factory.CreateClient());

        Assert.Contains("Sar:Operations:Incident:Coverage:SweepWidthM", string.Join(' ', error.Failures), StringComparison.Ordinal);
    }
}
