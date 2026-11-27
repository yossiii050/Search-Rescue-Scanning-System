using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Sar.Contracts;
using Sar.Operations.EventLog.Contracts;
using Sar.Operations.Kernel;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

/// <summary>S5-04 (#176, ADR-0021): the Event Log module (FR-901 to FR-906).</summary>
[Collection("infrastructure")]
public sealed class EventLogTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;

    private static StringContent Body(object value) => new(JsonSerializer.Serialize(value, Json), Encoding.UTF8, "application/json");

    private static async Task<Guid> OpenIncidentAsync(OperationsFactory factory)
    {
        using var client = factory.ClientFor("ic");
        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative),
            new StringContent("""{"name":"Log test","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}""", Encoding.UTF8, "application/json"));
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!.IncidentId;
    }

    /// <summary>Records an entry the way another module does: in a transaction of its own unit of work, committed or rolled back with the change.</summary>
    private static async Task<LogEntry?> RecordAsync(OperationsFactory factory, Guid incidentId, string type, string actor, bool commit = true, Action? fail = null)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var kernel = scope.ServiceProvider.GetRequiredService<KernelDbContext>();
        var log = scope.ServiceProvider.GetRequiredService<IEventLog>();
        await using var transaction = await kernel.Database.BeginTransactionAsync();
        var entry = await log.AppendAsync(kernel, new LogEntryDraft(incidentId, actor, type, [new LogRef { Kind = "incident", Id = incidentId }], LogEntryDraft.DataOf(new { name = "x" })), default);
        fail?.Invoke();
        if (!commit)
        {
            await transaction.RollbackAsync();
            return null;
        }

        await transaction.CommitAsync();
        return entry;
    }

    private static async Task<LogPage> PageAsync(HttpClient client, Guid incidentId, string query = "")
    {
        using var response = await client.GetAsync(new Uri($"/v1/incidents/{incidentId}/log{query}", UriKind.Relative));
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<LogPage>(Json))!;
    }

    private static async Task<string?> ReasonOf(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    // AC 1: FR-901 AC 1.
    [Fact]
    public async Task Every_entry_has_server_time_actor_type_refs_and_a_contiguous_sequence()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        var before = DateTimeOffset.UtcNow.AddSeconds(-1);

        for (var i = 0; i < 5; i++)
        {
            await RecordAsync(factory, incident, "subject-added", $"actor-{i % 2}");
        }

        using var client = factory.ClientFor("ic");
        var page = await PageAsync(client, incident);

        // Entry 1 is the opening of the incident (FR-201 AC 4).
        Assert.Equal([6L, 5, 4, 3, 2, 1], page.Items.Select(e => e.LogSeq));
        Assert.All(page.Items.Where(e => e.LogSeq > 1), e =>
        {
            Assert.True(e.ServerTime > before);
            Assert.StartsWith("actor-", e.Actor, StringComparison.Ordinal);
            Assert.Equal("subject-added", e.Type);
            Assert.Single(e.Refs);
            Assert.Equal(incident, e.IncidentId);
        });
    }

    // AC 5: a rolled-back change leaves no entry, a committed one always has one.
    [Fact]
    public async Task A_rolled_back_change_leaves_no_entry_and_the_next_entry_keeps_the_sequence_contiguous()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var client = factory.ClientFor("ic");

        await RecordAsync(factory, incident, "subject-added", "a");
        await RecordAsync(factory, incident, "subject-added", "a", commit: false);
        await Assert.ThrowsAsync<InvalidOperationException>(() => RecordAsync(factory, incident, "subject-added", "a", fail: () => throw new InvalidOperationException("forced failure")));
        await RecordAsync(factory, incident, "subject-changed", "a");

        var page = await PageAsync(client, incident);

        Assert.Equal([3L, 2, 1], page.Items.Select(e => e.LogSeq));
        Assert.Equal(["subject-changed", "subject-added", "incident-opened"], page.Items.Select(e => e.Type));
    }

    [Fact]
    public async Task Appending_outside_a_transaction_is_refused()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        await using var scope = factory.Services.CreateAsyncScope();
        var kernel = scope.ServiceProvider.GetRequiredService<KernelDbContext>();
        var log = scope.ServiceProvider.GetRequiredService<IEventLog>();

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            log.AppendAsync(kernel, new LogEntryDraft(incident, "a", "subject-added", [], LogEntryDraft.EmptyData), default));
    }

    [Fact]
    public async Task Concurrent_writers_of_one_incident_get_distinct_contiguous_sequences()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = await OpenIncidentAsync(factory);

        await Task.WhenAll(Enumerable.Range(0, 20).Select(i => RecordAsync(factory, incident, "subject-added", $"a{i}")));

        using var client = factory.ClientFor("ic");
        var page = await PageAsync(client, incident, "?limit=100");
        Assert.Equal(Enumerable.Range(1, 21).Select(i => (long)i).Reverse(), page.Items.Select(e => e.LogSeq));
    }

    // AC 6: filters combine (FR-905 AC 2), paging walks the whole log.
    [Fact]
    public async Task Filters_combine_and_paging_covers_every_entry_once()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        await RecordAsync(factory, incident, "subject-added", "alice");
        await RecordAsync(factory, incident, "subject-changed", "alice");
        await RecordAsync(factory, incident, "subject-added", "bob");
        await RecordAsync(factory, incident, "reference-point-added", "alice");
        await Task.Delay(20);
        var cut = DateTimeOffset.UtcNow;
        await Task.Delay(20);
        await RecordAsync(factory, incident, "subject-added", "alice");
        using var client = factory.ClientFor("ic");

        Assert.Equal(4, (await PageAsync(client, incident, "?type=subject-added&type=subject-changed")).Items.Count);
        Assert.Equal(3, (await PageAsync(client, incident, "?actor=alice&type=subject-added&type=subject-changed")).Items.Count);
        Assert.Equal([6L], (await PageAsync(client, incident, $"?actor=alice&type=subject-added&from={Uri.EscapeDataString(cut.ToString("O"))}")).Items.Select(e => e.LogSeq));
        Assert.Equal([2L], (await PageAsync(client, incident, $"?type=subject-added&actor=alice&to={Uri.EscapeDataString(cut.ToString("O"))}")).Items.Select(e => e.LogSeq).Order());

        var seen = new List<long>();
        long? before = null;
        do
        {
            var page = await PageAsync(client, incident, $"?limit=2{(before is null ? string.Empty : $"&beforeSeq={before}")}");
            seen.AddRange(page.Items.Select(e => e.LogSeq));
            before = page.NextBeforeSeq;
        }
        while (before is not null);

        Assert.Equal([6L, 5, 4, 3, 2, 1], seen);
    }

    [Theory]
    [InlineData("?limit=0")]
    [InlineData("?limit=201")]
    [InlineData("?beforeSeq=0")]
    [InlineData("?from=not-a-time")]
    public async Task Invalid_query_parameters_are_rejected(string query)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var client = factory.ClientFor("ic");

        using var response = await client.GetAsync(new Uri($"/v1/incidents/{incident}/log{query}", UriKind.Relative));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("request.schema-invalid", await ReasonOf(response));
    }

    // AC 4: FR-906 AC 1.
    [Theory]
    [InlineData("casual")]
    [InlineData(null)]
    public async Task A_request_without_log_view_is_rejected(string? principal)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var client = factory.ClientFor(principal);

        using var read = await client.GetAsync(new Uri($"/v1/incidents/{incident}/log", UriKind.Relative));
        using var write = await client.PostAsync(new Uri($"/v1/incidents/{incident}/log", UriKind.Relative), Body(new { text = "x", requestId = Guid.NewGuid() }));

        var expected = principal is null ? HttpStatusCode.Unauthorized : HttpStatusCode.Forbidden;
        Assert.Equal(expected, read.StatusCode);
        Assert.Equal(expected, write.StatusCode);
    }

    [Fact]
    public async Task Unknown_incident_is_404()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");

        using var response = await client.GetAsync(new Uri($"/v1/incidents/{Guid.NewGuid()}/log", UriKind.Relative));

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Equal("incident.not-found", await ReasonOf(response));
    }

    // FR-903 AC 1.
    [Fact]
    public async Task A_manual_entry_has_text_actor_location_and_a_reference_and_a_repeated_request_returns_the_original()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var client = factory.ClientFor("viewer");
        var request = new CreateLogEntryRequest
        {
            Text = "  Dog team returned  ",
            Location = new LatLon { Lat = 31.02, Lon = 34.96 },
            Ref = new LogRef { Kind = "participation", Id = Guid.NewGuid() },
            RequestId = Guid.NewGuid(),
        };

        using var first = await client.PostAsync(new Uri($"/v1/incidents/{incident}/log", UriKind.Relative), Body(request));
        using var again = await client.PostAsync(new Uri($"/v1/incidents/{incident}/log", UriKind.Relative), Body(request));

        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        var entry = (await first.Content.ReadFromJsonAsync<LogEntry>(Json))!;
        Assert.Equal("manual-entry", entry.Type);
        Assert.Equal("Dog team returned", entry.Text);
        Assert.Equal(31.02, entry.Location!.Lat);
        Assert.Equal(request.Ref.Id, Assert.Single(entry.Refs).Id);
        Assert.Contains("viewer", entry.Actor, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(entry.EntryId, (await again.Content.ReadFromJsonAsync<LogEntry>(Json))!.EntryId);
        Assert.Single((await PageAsync(client, incident)).Items, e => e.Type == "manual-entry");
    }

    [Theory]
    [InlineData("""{"text":"","requestId":"7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02"}""")]
    [InlineData("""{"text":"x","location":{"lat":131,"lon":1},"requestId":"7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02"}""")]
    [InlineData("""{"text":"x"}""")]
    [InlineData("not json")]
    public async Task An_invalid_manual_entry_is_rejected(string body)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var client = factory.ClientFor("ic");

        using var response = await client.PostAsync(new Uri($"/v1/incidents/{incident}/log", UriKind.Relative), new StringContent(body, Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("request.schema-invalid", await ReasonOf(response));
    }

    // AC 3: FR-904 AC 2.
    [Fact]
    public async Task A_correction_links_to_the_original_and_both_are_returned()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var client = factory.ClientFor("ic");
        var original = (await (await client.PostAsync(new Uri($"/v1/incidents/{incident}/log", UriKind.Relative), Body(new { text = "Returned 09:30", requestId = Guid.NewGuid() }))).Content.ReadFromJsonAsync<LogEntry>(Json))!;

        using var response = await client.PostAsync(new Uri($"/v1/incidents/{incident}/log/{original.EntryId}/corrections", UriKind.Relative), Body(new { text = "Returned 09:40", requestId = Guid.NewGuid() }));

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var correction = (await response.Content.ReadFromJsonAsync<LogEntry>(Json))!;
        Assert.Equal("correction", correction.Type);
        Assert.Equal(original.EntryId, correction.CorrectsEntryId);
        var page = await PageAsync(client, incident);
        Assert.Equal([correction.EntryId, original.EntryId], page.Items.Take(2).Select(e => e.EntryId));
        Assert.Equal("Returned 09:30", page.Items[1].Text);

        // A correction can itself be corrected.
        using var second = await client.PostAsync(new Uri($"/v1/incidents/{incident}/log/{correction.EntryId}/corrections", UriKind.Relative), Body(new { text = "Returned 09:41", requestId = Guid.NewGuid() }));
        Assert.Equal(HttpStatusCode.Created, second.StatusCode);
    }

    [Fact]
    public async Task A_correction_of_an_entry_of_another_incident_or_an_unknown_entry_is_404()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var one = await OpenIncidentAsync(factory);
        var two = await OpenIncidentAsync(factory);
        using var client = factory.ClientFor("ic");
        var entry = (await (await client.PostAsync(new Uri($"/v1/incidents/{one}/log", UriKind.Relative), Body(new { text = "x", requestId = Guid.NewGuid() }))).Content.ReadFromJsonAsync<LogEntry>(Json))!;

        using var other = await client.PostAsync(new Uri($"/v1/incidents/{two}/log/{entry.EntryId}/corrections", UriKind.Relative), Body(new { text = "y", requestId = Guid.NewGuid() }));
        using var unknown = await client.PostAsync(new Uri($"/v1/incidents/{one}/log/{Guid.NewGuid()}/corrections", UriKind.Relative), Body(new { text = "y", requestId = Guid.NewGuid() }));

        Assert.Equal(HttpStatusCode.NotFound, other.StatusCode);
        Assert.Equal("log-entry.not-found", await ReasonOf(other));
        Assert.Equal("log-entry.not-found", await ReasonOf(unknown));
        Assert.Equal("incident-opened", Assert.Single((await PageAsync(client, two)).Items).Type); // only its own opening
    }

    // FR-215 AC 1: nothing is shared between incidents.
    [Fact]
    public async Task Two_incidents_have_separate_logs_and_sequences()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var one = await OpenIncidentAsync(factory);
        var two = await OpenIncidentAsync(factory);
        await RecordAsync(factory, one, "subject-added", "a");
        await RecordAsync(factory, one, "subject-added", "a");
        await RecordAsync(factory, two, "subject-added", "b");
        using var client = factory.ClientFor("ic");

        Assert.Equal([3L, 2, 1], (await PageAsync(client, one)).Items.Select(e => e.LogSeq));
        Assert.Equal([2L, 1], (await PageAsync(client, two)).Items.Select(e => e.LogSeq));
    }

    // FR-214 AC 1.
    [Fact]
    public async Task Manual_entries_and_corrections_are_rejected_on_a_closed_incident()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        using var client = factory.ClientFor("ic");
        var entry = (await (await client.PostAsync(new Uri($"/v1/incidents/{incident}/log", UriKind.Relative), Body(new { text = "x", requestId = Guid.NewGuid() }))).Content.ReadFromJsonAsync<LogEntry>(Json))!;
        await using (var connection = new NpgsqlConnection(factory.ConnectionString))
        {
            await connection.OpenAsync();
            await using var close = new NpgsqlCommand("UPDATE incident.incidents SET state = 'closed'", connection);
            await close.ExecuteNonQueryAsync();
        }

        using var manual = await client.PostAsync(new Uri($"/v1/incidents/{incident}/log", UriKind.Relative), Body(new { text = "y", requestId = Guid.NewGuid() }));
        using var correction = await client.PostAsync(new Uri($"/v1/incidents/{incident}/log/{entry.EntryId}/corrections", UriKind.Relative), Body(new { text = "y", requestId = Guid.NewGuid() }));

        Assert.Equal(HttpStatusCode.UnprocessableEntity, manual.StatusCode);
        Assert.Equal("incident.not-open", await ReasonOf(manual));
        Assert.Equal("incident.not-open", await ReasonOf(correction));
        Assert.Equal(2, (await PageAsync(client, incident)).Items.Count); // reading stays possible (FR-1011)
    }

    // AC 2: FR-904 AC 1.
    [Theory]
    [InlineData("PUT")]
    [InlineData("PATCH")]
    [InlineData("DELETE")]
    public async Task No_endpoint_edits_or_deletes_an_entry(string method)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        var entry = (await RecordAsync(factory, incident, "subject-added", "a"))!;
        using var client = factory.ClientFor("ic");

        foreach (var path in new[] { $"/v1/incidents/{incident}/log", $"/v1/incidents/{incident}/log/{entry.EntryId}" })
        {
            using var response = await client.SendAsync(new HttpRequestMessage(new HttpMethod(method), new Uri(path, UriKind.Relative)) { Content = Body(new { text = "x" }) });
            Assert.Contains(response.StatusCode, new[] { HttpStatusCode.NotFound, HttpStatusCode.MethodNotAllowed });
        }

        Assert.Equal(2, (await PageAsync(client, incident)).Items.Count);
    }

    [Fact]
    public async Task The_database_refuses_to_change_an_entry_even_for_the_owner_and_the_runtime_role_lacks_the_privileges()
    {
        var suffix = Guid.NewGuid().ToString("N")[..10];
        var role = "log_app_" + suffix;
        await using (var admin = new NpgsqlConnection(infra.AdminConnectionString))
        {
            await admin.OpenAsync();
            await using var create = new NpgsqlCommand($"CREATE ROLE \"{role}\" LOGIN PASSWORD 'rt-{suffix}'", admin);
            await create.ExecuteNonQueryAsync();
        }

        await using var factory = await OperationsFactory.CreateAsync(infra, extra: new() { ["Sar:Operations:Database:RuntimeRole"] = role });
        var incident = await OpenIncidentAsync(factory);
        await RecordAsync(factory, incident, "subject-added", "a");

        async Task<string?> RunAsync(string connectionString, string sql)
        {
            await using var connection = new NpgsqlConnection(connectionString);
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand(sql, connection);
            try
            {
                await command.ExecuteNonQueryAsync();
                return null;
            }
            catch (PostgresException e)
            {
                return e.SqlState;
            }
        }

        // Owner connection: the triggers are the second line.
        foreach (var sql in new[] { "UPDATE eventlog.entries SET actor = 'x'", "DELETE FROM eventlog.entries", "TRUNCATE eventlog.entries" })
        {
            Assert.Equal("42501", await RunAsync(factory.ConnectionString, sql));
        }

        // Runtime role: no privileges either, but SELECT and INSERT work.
        var runtime = new NpgsqlConnectionStringBuilder(factory.ConnectionString) { Username = role, Password = $"rt-{suffix}", Pooling = false }.ConnectionString;
        foreach (var sql in new[] { "UPDATE eventlog.entries SET actor = 'x'", "DELETE FROM eventlog.entries", "TRUNCATE eventlog.entries" })
        {
            Assert.Equal("42501", await RunAsync(runtime, sql));
        }

        Assert.Null(await RunAsync(runtime, "SELECT count(*) FROM eventlog.entries"));
        Assert.Null(await RunAsync(runtime, "INSERT INTO eventlog.counters (incident_id, last_seq) VALUES (gen_random_uuid(), 1)"));
    }

    [Fact]
    public async Task Every_entry_is_published_through_the_outbox_with_a_stream_sequence()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = await OpenIncidentAsync(factory);
        var entry = (await RecordAsync(factory, incident, "subject-added", "a"))!;

        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT count(*) FROM eventlog.outbox WHERE payload LIKE @p", connection);
        command.Parameters.AddWithValue("p", $"%{entry.EntryId}%");
        Assert.Equal(1L, await command.ExecuteScalarAsync());
    }
}
