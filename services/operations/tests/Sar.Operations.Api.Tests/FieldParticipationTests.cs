using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Npgsql;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

[Collection("infrastructure")]
public sealed class FieldParticipationTests(InfrastructureFixture infra)
{
    [Fact]
    public async Task Field_join_is_owned_idempotent_and_uses_identity_trust_level()
    {
        using var tokens = new TestTokenIssuer();
        var extra = TestTokenIssuer.Settings;
        extra["Sar:Authorization:Development:Enabled"] = "true";
        extra["Sar:Authorization:IdentityConsumer:Durable"] = "field-" + Guid.NewGuid().ToString("N")[..12];
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: extra);
        factory.Tokens = tokens;
        var incident = await OpenAsync(factory);
        var owner = Guid.NewGuid();
        var stranger = Guid.NewGuid();
        await SeedUserAsync(factory, owner, ["trained", "medical-sensitive"]);
        await SeedUserAsync(factory, stranger, []);

        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(owner));
        var requestId = Guid.NewGuid();
        using var first = await client.PostAsync($"/v1/incidents/{incident:D}/participations", Json($$"""{"requestId":"{{requestId}}","dataNoticeAcceptedAt":"2026-12-07T12:00:00Z"}"""));
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        var participation = JsonDocument.Parse(await first.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("joined", participation.GetProperty("state").GetString());
        Assert.False(participation.GetProperty("isSimulated").GetBoolean());
        Assert.DoesNotContain("medical-sensitive", participation.GetProperty("qualifications").EnumerateArray().Select(code => code.GetString()));
        var participationId = participation.GetProperty("participationId").GetGuid();

        using var replay = await client.PostAsync($"/v1/incidents/{incident:D}/participations", Json($$"""{"requestId":"{{requestId}}","dataNoticeAcceptedAt":"2026-12-07T12:00:00Z"}"""));
        Assert.Equal(HttpStatusCode.OK, replay.StatusCode);
        Assert.Equal(participationId, JsonDocument.Parse(await replay.Content.ReadAsStringAsync()).RootElement.GetProperty("participationId").GetGuid());

        using var ownedView = await client.GetAsync($"/v1/field/participations/{participationId:D}");
        Assert.Equal(HttpStatusCode.OK, ownedView.StatusCode);
        using var stateChange = await client.PostAsync($"/v1/participations/{participationId:D}/state", Json("""{"targetState":"scanning","expectedVersion":1}"""));
        Assert.Equal(HttpStatusCode.OK, stateChange.StatusCode);

        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(stranger));
        using var hidden = await client.GetAsync($"/v1/field/participations/{participationId:D}");
        Assert.Equal(HttpStatusCode.NotFound, hidden.StatusCode);
        using var forbiddenChange = await client.PostAsync($"/v1/participations/{participationId:D}/state", Json("""{"targetState":"paused","expectedVersion":2}"""));
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenChange.StatusCode);

        var secondIncident = await OpenAsync(factory);
        using var casualJoin = await client.PostAsync($"/v1/incidents/{secondIncident:D}/participations", Json($$"""{"requestId":"{{Guid.NewGuid()}}","dataNoticeAcceptedAt":"2026-12-07T12:00:00Z"}"""));
        Assert.Equal(HttpStatusCode.Created, casualJoin.StatusCode);
        Assert.Equal("pending-approval", JsonDocument.Parse(await casualJoin.Content.ReadAsStringAsync()).RootElement.GetProperty("state").GetString());
    }

    [Fact]
    public async Task Join_accepts_a_device_clock_slightly_ahead_but_rejects_a_far_future_data_notice_time()
    {
        using var tokens = new TestTokenIssuer();
        var extra = TestTokenIssuer.Settings;
        extra["Sar:Authorization:Development:Enabled"] = "true";
        extra["Sar:Authorization:IdentityConsumer:Durable"] = "field-" + Guid.NewGuid().ToString("N")[..12];
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: extra);
        factory.Tokens = tokens;
        var incident = await OpenAsync(factory);
        var skewed = Guid.NewGuid();
        var wrong = Guid.NewGuid();
        await SeedUserAsync(factory, skewed, ["trained"]);
        await SeedUserAsync(factory, wrong, ["trained"]);

        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(wrong));
        var farFuture = DateTimeOffset.UtcNow.AddHours(1).ToString("O");
        using var rejected = await client.PostAsync($"/v1/incidents/{incident:D}/participations", Json($$"""{"requestId":"{{Guid.NewGuid()}}","dataNoticeAcceptedAt":"{{farFuture}}"}"""));
        Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);

        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(skewed));
        var slightlyAhead = DateTimeOffset.UtcNow.AddMinutes(2).ToString("O");
        using var accepted = await client.PostAsync($"/v1/incidents/{incident:D}/participations", Json($$"""{"requestId":"{{Guid.NewGuid()}}","dataNoticeAcceptedAt":"{{slightlyAhead}}"}"""));
        Assert.Equal(HttpStatusCode.Created, accepted.StatusCode);
    }

    /// <summary>S9-02 (S8-10 AC 1): one case per rejection of ICD-004 section 1.21 rule 3, plus the 400 validation branch.</summary>
    [Theory]
    [InlineData("incident-unknown", 404, "incident.not-found")]
    [InlineData("incident-closed", 422, "incident.not-open")]
    [InlineData("search-ended", 422, "incident.not-accepting-joins")]
    [InlineData("active-elsewhere", 409, "participation.already-active")]
    [InlineData("removed-here", 403, "participation.rejoin-not-allowed")]
    [InlineData("battery-out-of-range", 400, "request.schema-invalid")]
    [InlineData("body-not-json", 400, "request.schema-invalid")]
    public async Task Join_rejections_follow_ICD_004_section_1_21_rule_3(string situation, int status, string reasonCode)
    {
        using var tokens = new TestTokenIssuer();
        await using var factory = await StartAsync(tokens);
        var user = Guid.NewGuid();
        await SeedUserAsync(factory, user, ["trained"]);
        using var ic = factory.ClientFor("ic");
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(user));

        var incident = await OpenAsync(factory);
        var body = JoinBody();
        switch (situation)
        {
            case "incident-unknown":
                incident = Guid.NewGuid();
                break;
            case "incident-closed":
                using (var closed = await ic.PostAsync($"/v1/incidents/{incident:D}/close", Json("""{"outcome":"exercise","expectedVersion":1}""")))
                {
                    Assert.Equal(HttpStatusCode.OK, closed.StatusCode);
                }

                break;
            case "search-ended":
                using (var ended = await ic.PostAsync($"/v1/incidents/{incident:D}/end-search", Json("""{"expectedVersion":1}""")))
                {
                    Assert.Equal(HttpStatusCode.OK, ended.StatusCode);
                }

                break;
            case "active-elsewhere":
                _ = await JoinAsync(client, await OpenAsync(factory));
                break;
            case "removed-here":
                var removed = await JoinAsync(client, incident);
                using (var removal = await ic.PostAsync($"/v1/participations/{removed:D}/remove", Json("""{"expectedVersion":1}""")))
                {
                    Assert.Equal(HttpStatusCode.OK, removal.StatusCode);
                }

                break;
            case "battery-out-of-range":
                body = JoinBody(""","batteryPctAtJoin":150""");
                break;
            case "body-not-json":
                body = "not json";
                break;
            default:
                throw new ArgumentOutOfRangeException(nameof(situation), situation, null);
        }

        var eventsBefore = await ParticipationEventCountAsync(factory);
        using var response = await client.PostAsync($"/v1/incidents/{incident:D}/participations", Json(body));

        Assert.Equal(status, (int)response.StatusCode);
        Assert.Equal(reasonCode, await ReasonOf(response));
        Assert.Equal(eventsBefore, await ParticipationEventCountAsync(factory)); // a rejected join creates no participation
    }

    /// <summary>S9-02 (S8-10 AC 2): a user participation is in the C2 snapshot and in the live operations stream with its owner.</summary>
    [Fact]
    public async Task User_participation_is_in_the_C2_snapshot_and_the_participation_upserted_event_carries_the_owner()
    {
        using var tokens = new TestTokenIssuer();
        await using var factory = await StartAsync(tokens);
        var owner = Guid.NewGuid();
        await SeedUserAsync(factory, owner, ["trained"]);
        var incident = await OpenAsync(factory);
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(owner));
        var participationId = await JoinAsync(client, incident);

        using var snapshotResponse = await factory.ClientFor("viewer").GetAsync($"/v1/c2/incidents/{incident:D}/operations-snapshot");
        Assert.Equal(HttpStatusCode.OK, snapshotResponse.StatusCode);
        var snapshotText = await snapshotResponse.Content.ReadAsStringAsync();
        var snapshotContract = ContractSchemas.Validate("c2", "OperationsSnapshot", snapshotText);
        Assert.True(snapshotContract.IsValid, string.Join("; ", snapshotContract.Errors));
        var snapshot = JsonDocument.Parse(snapshotText).RootElement;
        var participant = Assert.Single(snapshot.GetProperty("participants").EnumerateArray(), p => p.GetProperty("participationId").GetGuid() == participationId);
        Assert.False(participant.GetProperty("isSimulated").GetBoolean());
        Assert.Equal("joined", participant.GetProperty("state").GetString());
        Assert.Equal("Field user", participant.GetProperty("displayName").GetString());
        Assert.False(participant.TryGetProperty("userId", out _)); // the owner stays in the producing service (NFR-702, ICD-002)

        var upserted = (await ParticipationEventsAsync(factory))
            .Where(e => e.GetProperty("type").GetString() == "sar.operations.participation-upserted.v1")
            .Single(e => e.GetProperty("data").GetProperty("participationId").GetGuid() == participationId);
        var envelopeContract = ContractSchemas.Validate("events", "EventEnvelope", upserted.GetRawText());
        Assert.True(envelopeContract.IsValid, string.Join("; ", envelopeContract.Errors));
        var dataContract = ContractSchemas.Validate("operations", "ParticipationUpsertedData", upserted.GetProperty("data").GetRawText());
        Assert.True(dataContract.IsValid, string.Join("; ", dataContract.Errors));
        Assert.Equal(incident, upserted.GetProperty("incidentid").GetGuid());
        var data = upserted.GetProperty("data");
        Assert.Equal(owner, data.GetProperty("userId").GetGuid()); // ICD-004 section 2.3: telemetry authorizes the owner's uploads with it
        Assert.False(data.GetProperty("isSimulated").GetBoolean());
        Assert.True(upserted.GetProperty("streamseq").GetInt64() <= snapshot.GetProperty("asOfSeq").GetInt64()); // the snapshot covers the event
    }

    /// <summary>S9-02: the field incident list is ordered by openedAt descending (ICD-004 section 1.21).</summary>
    [Fact]
    public async Task Field_incident_list_is_ordered_by_opened_at_descending()
    {
        using var tokens = new TestTokenIssuer();
        await using var factory = await StartAsync(tokens);
        var user = Guid.NewGuid();
        await SeedUserAsync(factory, user, ["trained"]);
        var opened = new List<Guid>();
        for (var i = 0; i < 3; i++)
        {
            opened.Add(await OpenAsync(factory));
            await Task.Delay(5); // distinct openedAt values (millisecond resolution)
        }

        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(user));
        using var response = await client.GetAsync("/v1/field/incidents");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var items = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("items").EnumerateArray().ToList();

        var openedAt = items.Select(item => item.GetProperty("openedAt").GetDateTimeOffset()).ToList();
        Assert.Equal(openedAt.OrderByDescending(time => time), openedAt);
        Assert.Equal(Enumerable.Reverse(opened), items.Select(item => item.GetProperty("incidentId").GetGuid()).Where(opened.Contains));
    }

    /// <summary>S9-02: GET /v1/field/participations/{id} needs incidents.join (ICD-004 section 1.21), not scan.operate.</summary>
    [Fact]
    public async Task Field_participation_read_needs_incidents_join()
    {
        using var tokens = new TestTokenIssuer();
        await using var factory = await StartAsync(tokens);
        var owner = Guid.NewGuid();
        await SeedUserAsync(factory, owner, []); // casual: the smallest trust bundle still holds incidents.join
        var incident = await OpenAsync(factory);
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.User(owner));
        var participationId = await JoinAsync(client, incident);

        using var owned = await client.GetAsync($"/v1/field/participations/{participationId:D}");
        Assert.Equal(HttpStatusCode.OK, owned.StatusCode);

        // The simulator service client holds scan.operate but not incidents.join: denied before the owner lookup (scan.operate gave 404 here).
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.Client("simulator"));
        using var scanOnly = await client.GetAsync($"/v1/field/participations/{participationId:D}");
        Assert.Equal(HttpStatusCode.Forbidden, scanOnly.StatusCode);
        Assert.Equal("auth.capability-missing", await ReasonOf(scanOnly));

        using var anonymous = factory.CreateClient();
        using var unauthenticated = await anonymous.GetAsync($"/v1/field/participations/{participationId:D}");
        Assert.Equal(HttpStatusCode.Unauthorized, unauthenticated.StatusCode);
    }

    private async Task<OperationsFactory> StartAsync(TestTokenIssuer tokens)
    {
        var extra = TestTokenIssuer.Settings;
        extra["Sar:Authorization:Development:Enabled"] = "true";
        extra["Sar:Authorization:IdentityConsumer:Durable"] = "field-" + Guid.NewGuid().ToString("N")[..12];
        var factory = await OperationsFactory.CreateAsync(infra, extra: extra);
        factory.Tokens = tokens;
        factory.CreateClient().Dispose(); // starts the host, which creates the identity read model that SeedUserAsync writes to
        return factory;
    }

    private static string JoinBody(string extra = "") =>
        $$"""{"requestId":"{{Guid.NewGuid()}}","dataNoticeAcceptedAt":"2026-12-07T12:00:00Z"{{extra}}}""";

    private static async Task<Guid> JoinAsync(HttpClient client, Guid incident)
    {
        using var response = await client.PostAsync($"/v1/incidents/{incident:D}/participations", Json(JoinBody()));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("participationId").GetGuid();
    }

    private static async Task<string?> ReasonOf(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    /// <summary>The events of the Participation module, read from its outbox (they are there whether or not NATS has them yet).</summary>
    private static async Task<List<JsonElement>> ParticipationEventsAsync(OperationsFactory factory)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT payload FROM participation.outbox ORDER BY seq", connection);
        await using var reader = await command.ExecuteReaderAsync();
        var events = new List<JsonElement>();
        while (await reader.ReadAsync())
        {
            events.Add(JsonDocument.Parse(reader.GetString(0)).RootElement.Clone());
        }

        return events;
    }

    private static async Task<int> ParticipationEventCountAsync(OperationsFactory factory) => (await ParticipationEventsAsync(factory)).Count;

    private static async Task<Guid> OpenAsync(OperationsFactory factory)
    {
        using var client = factory.ClientFor("ic");
        using var response = await client.PostAsync("/v1/incidents", Json("""{"name":"Field","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}"""));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("incidentId").GetGuid();
    }

    private static async Task SeedUserAsync(OperationsFactory factory, Guid userId, string[] qualifications)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("INSERT INTO identity_users (user_id, version, status, global_roles, qualification_codes, display_name) VALUES (@id, 1, 'active', ARRAY[]::text[], @qualifications, @name)", connection);
        command.Parameters.AddWithValue("id", userId);
        command.Parameters.AddWithValue("qualifications", qualifications);
        command.Parameters.AddWithValue("name", "Field user");
        await command.ExecuteNonQueryAsync();
    }

    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");
}
