using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Npgsql;
using Sar.Contracts;
using Sar.Testing;

namespace Sar.SubjectVault.Api.Tests;

/// <summary>S5-10 (#182): the sensitive fields API and the read model (FR-208 AC 1, FR-209, FR-214 AC 1, FR-1006; ADR-0022).</summary>
[Collection("infrastructure")]
public sealed class VaultApiTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;
    private const string Secret = "SECRET-DIAGNOSIS-DO-NOT-LEAK";

    private static string Url(Guid? subject = null) => $"/v1/subjects/{subject ?? VaultFactory.Subject}/sensitive";

    private static StringContent Body(string json) => new(json, Encoding.UTF8, "application/json");

    private static string Put(long version = 0, string background = Secret, string contacts = """[{"name":"Fictional Parent","relation":"mother","phone":"+972500000001","notes":"SECRET-NOTE"}]""") =>
        $$"""{"sensitiveBackground":"{{background}}","contacts":{{contacts}},"expectedVersion":{{version}}}""";

    private static async Task<VaultFactory> ReadyAsync(InfrastructureFixture infra, Dictionary<string, string?>? extra = null)
    {
        var factory = await VaultFactory.CreateAsync(infra, extra);
        await factory.IncidentAsync();
        await factory.SubjectAsync();
        return factory;
    }

    private static async Task<string?> ReasonOf(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();

    private static async Task<List<string>> OutboxAsync(VaultFactory factory)
    {
        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT payload FROM outbox ORDER BY seq", connection);
        await using var reader = await command.ExecuteReaderAsync();
        var payloads = new List<string>();
        while (await reader.ReadAsync())
        {
            payloads.Add(reader.GetString(0));
        }

        return payloads;
    }

    // AC 1: FR-1006 AC 1.
    [Theory]
    [InlineData("limited")]
    [InlineData("casual")]
    public async Task A_user_without_subjects_sensitive_view_is_rejected_even_with_every_other_c2_capability(string principal)
    {
        await using var factory = await ReadyAsync(infra);
        using var client = factory.ClientFor(principal);

        using var response = await client.GetAsync(new Uri(Url(), UriKind.Relative));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.Equal("auth.capability-missing", await ReasonOf(response));
    }

    [Fact]
    public async Task Unauthenticated_requests_are_401_and_a_user_without_manage_cannot_write()
    {
        await using var factory = await ReadyAsync(infra);
        using var anonymous = factory.ClientFor(null);
        using var casual = factory.ClientFor("casual");

        using var read = await anonymous.GetAsync(new Uri(Url(), UriKind.Relative));
        using var write = await casual.PutAsync(new Uri(Url(), UriKind.Relative), Body(Put()));

        Assert.Equal(HttpStatusCode.Unauthorized, read.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, write.StatusCode);
    }

    [Fact]
    public async Task A_subject_never_written_reads_as_empty_with_version_zero_and_no_store()
    {
        await using var factory = await ReadyAsync(infra);
        using var client = factory.ClientFor("operator");

        using var response = await client.GetAsync(new Uri(Url(), UriKind.Relative));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("no-store", response.Headers.CacheControl?.ToString());
        var data = (await response.Content.ReadFromJsonAsync<SensitiveSubjectData>(Json))!;
        Assert.Equal((0L, 0, null), (data.Version, data.Contacts.Count, data.SensitiveBackground));
    }

    // FR-208 AC 1, FR-209: write, read back, edit.
    [Fact]
    public async Task Sensitive_fields_are_written_read_back_and_replaced_with_versions()
    {
        await using var factory = await ReadyAsync(infra);
        using var client = factory.ClientFor("operator");

        using var first = await client.PutAsync(new Uri(Url(), UriKind.Relative), Body(Put()));
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal("no-store", first.Headers.CacheControl?.ToString());
        var result = (await first.Content.ReadFromJsonAsync<SensitiveWriteResult>(Json))!;
        Assert.Equal(1, result.Version);
        var text = await first.Content.ReadAsStringAsync();
        Assert.DoesNotContain("SECRET", text, StringComparison.Ordinal); // a write never serves as a read

        var read = (await client.GetFromJsonAsync<SensitiveSubjectData>(new Uri(Url(), UriKind.Relative), Json))!;
        Assert.Equal((Secret, 1L, "Fictional Parent"), (read.SensitiveBackground, read.Version, read.Contacts[0].Name));
        Assert.Contains("operator", read.UpdatedBy, StringComparison.OrdinalIgnoreCase);

        using var second = await client.PutAsync(new Uri(Url(), UriKind.Relative), Body(Put(version: 1, background: "Updated background", contacts: "[]")));
        var after = (await client.GetFromJsonAsync<SensitiveSubjectData>(new Uri(Url(), UriKind.Relative), Json))!;
        Assert.Equal(("Updated background", 2L, 0), (after.SensitiveBackground, after.Version, after.Contacts.Count));
    }

    // AC 4: the published event carries no value (schema and test).
    [Fact]
    public async Task The_event_names_the_changed_fields_and_never_carries_a_value()
    {
        await using var factory = await ReadyAsync(infra);
        using var client = factory.ClientFor("operator");

        (await client.PutAsync(new Uri(Url(), UriKind.Relative), Body(Put()))).EnsureSuccessStatusCode();
        (await client.PutAsync(new Uri(Url(), UriKind.Relative), Body(Put(version: 1, contacts: "[]")))).EnsureSuccessStatusCode(); // only the contacts change

        var events = await OutboxAsync(factory);
        Assert.Equal(2, events.Count);
        foreach (var payload in events)
        {
            Assert.DoesNotContain("SECRET", payload, StringComparison.Ordinal);
            Assert.DoesNotContain("Fictional Parent", payload, StringComparison.Ordinal);
            Assert.DoesNotContain("+972500000001", payload, StringComparison.Ordinal);
            var envelope = JsonDocument.Parse(payload).RootElement;
            Assert.Equal("sar.subject-vault.sensitive-fields-changed.v1", envelope.GetProperty("type").GetString());
            Assert.Equal("subject-vault", envelope.GetProperty("source").GetString());
            Assert.Equal(VaultFactory.Incident, envelope.GetProperty("incidentid").GetGuid());
            var validation = ContractSchemas.Validate("subject-vault", "SensitiveFieldsChangedData", envelope.GetProperty("data").GetRawText());
            Assert.True(validation.IsValid, string.Join("; ", validation.Errors));
        }

        var first = JsonDocument.Parse(events[0]).RootElement.GetProperty("data");
        var second = JsonDocument.Parse(events[1]).RootElement.GetProperty("data");
        Assert.Equal(["contacts", "sensitiveBackground"], first.GetProperty("changedFields").EnumerateArray().Select(f => f.GetString()!).Order());
        Assert.Equal(["contacts"], second.GetProperty("changedFields").EnumerateArray().Select(f => f.GetString()!));
        Assert.Equal(2, second.GetProperty("version").GetInt64());
    }

    [Fact]
    public async Task A_write_that_changes_nothing_stores_nothing_and_publishes_nothing()
    {
        await using var factory = await ReadyAsync(infra);
        using var client = factory.ClientFor("operator");
        (await client.PutAsync(new Uri(Url(), UriKind.Relative), Body(Put()))).EnsureSuccessStatusCode();

        using var same = await client.PutAsync(new Uri(Url(), UriKind.Relative), Body(Put(version: 1)));

        Assert.Equal(HttpStatusCode.OK, same.StatusCode);
        Assert.Equal(1, (await same.Content.ReadFromJsonAsync<SensitiveWriteResult>(Json))!.Version);
        Assert.Single(await OutboxAsync(factory));
    }

    [Fact]
    public async Task A_stale_version_is_a_conflict_that_says_by_whom_and_when()
    {
        await using var factory = await ReadyAsync(infra);
        using var client = factory.ClientFor("operator");
        (await client.PutAsync(new Uri(Url(), UriKind.Relative), Body(Put()))).EnsureSuccessStatusCode();

        using var stale = await client.PutAsync(new Uri(Url(), UriKind.Relative), Body(Put(version: 0, background: "Other")));
        using var firstWriteAgain = await factory.ClientFor("commander").PutAsync(new Uri(Url(), UriKind.Relative), Body(Put(version: 5, background: "Other")));

        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal("concurrency.version-conflict", await ReasonOf(stale));
        var data = JsonDocument.Parse(await stale.Content.ReadAsStringAsync()).RootElement.GetProperty("data");
        Assert.Equal(1, data.GetProperty("currentVersion").GetInt64());
        Assert.Contains("operator", data.GetProperty("changedBy").GetString(), StringComparison.OrdinalIgnoreCase);
        Assert.Equal(HttpStatusCode.Conflict, firstWriteAgain.StatusCode);
    }

    [Theory]
    [InlineData("""{"contacts":[],"expectedVersion":-1}""")]
    [InlineData("""{"contacts":[{"name":""}],"expectedVersion":0}""")]
    [InlineData("""{"contacts":[{"name":"A","phone":"050-0000000"}],"expectedVersion":0}""")]
    [InlineData("""{"contacts":[{"name":"A","notes":"x"}, {"name":"B"}, {"name":"C"}, {"name":"D"}, {"name":"E"}, {"name":"F"}, {"name":"G"}, {"name":"H"}, {"name":"I"}, {"name":"J"}, {"name":"K"}],"expectedVersion":0}""")]
    [InlineData("""{"expectedVersion":0}""")]
    [InlineData("not json")]
    public async Task An_invalid_write_is_rejected_and_stores_nothing(string body)
    {
        await using var factory = await ReadyAsync(infra);
        using var client = factory.ClientFor("operator");

        using var response = await client.PutAsync(new Uri(Url(), UriKind.Relative), Body(body));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("request.schema-invalid", await ReasonOf(response));
        Assert.Empty(await OutboxAsync(factory));
    }

    [Fact]
    public async Task A_very_long_background_is_rejected()
    {
        await using var factory = await ReadyAsync(infra);
        using var client = factory.ClientFor("operator");

        using var response = await client.PutAsync(new Uri(Url(), UriKind.Relative), Body(Put(background: new string('x', 4001))));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    // AC 2: the catch-up wait (ADR-0022 rule 5).
    [Fact]
    public async Task A_write_right_after_the_subject_was_created_waits_for_the_read_model_and_succeeds()
    {
        await using var factory = await VaultFactory.CreateAsync(infra, new() { ["Sar:SubjectVault:CatchUpWaitMs"] = "3000" });
        await factory.IncidentAsync();
        using var client = factory.ClientFor("operator");

        var writing = client.PutAsync(new Uri(Url(), UriKind.Relative), Body(Put()));
        await Task.Delay(400); // the subject event arrives while the request waits
        await factory.SubjectAsync();

        using var response = await writing;
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task A_subject_that_is_unknown_after_the_wait_is_404()
    {
        await using var factory = await VaultFactory.CreateAsync(infra);
        await factory.IncidentAsync();
        using var client = factory.ClientFor("operator");
        var started = DateTimeOffset.UtcNow;

        using var read = await client.GetAsync(new Uri(Url(Guid.NewGuid()), UriKind.Relative));
        using var write = await client.PutAsync(new Uri(Url(Guid.NewGuid()), UriKind.Relative), Body(Put()));

        Assert.Equal("subject.not-found", await ReasonOf(read));
        Assert.Equal(HttpStatusCode.NotFound, write.StatusCode);
        Assert.True(DateTimeOffset.UtcNow - started >= TimeSpan.FromMilliseconds(900), "each request waited for the read model");
    }

    // AC 3: FR-214 AC 1.
    [Fact]
    public async Task A_closed_incident_rejects_writes_but_stays_readable()
    {
        await using var factory = await ReadyAsync(infra);
        using var client = factory.ClientFor("operator");
        (await client.PutAsync(new Uri(Url(), UriKind.Relative), Body(Put()))).EnsureSuccessStatusCode();
        await factory.IncidentAsync(version: 2, state: "closed", closedAt: DateTimeOffset.UtcNow);

        using var write = await client.PutAsync(new Uri(Url(), UriKind.Relative), Body(Put(version: 1, background: "Late edit")));
        using var read = await client.GetAsync(new Uri(Url(), UriKind.Relative));

        Assert.Equal(HttpStatusCode.UnprocessableEntity, write.StatusCode);
        Assert.Equal("incident.not-open", await ReasonOf(write));
        Assert.Equal(HttpStatusCode.OK, read.StatusCode); // FR-1011
        Assert.Equal(Secret, (await read.Content.ReadFromJsonAsync<SensitiveSubjectData>(Json))!.SensitiveBackground);
    }

    [Fact]
    public async Task The_capability_scope_is_the_mode_of_the_incident_from_the_read_model()
    {
        await using var factory = await VaultFactory.CreateAsync(infra);
        var real = Guid.NewGuid();
        var realSubject = Guid.NewGuid();
        await factory.IncidentAsync(mode: "real", incident: real);
        await factory.SubjectAsync(subject: realSubject, incident: real);
        await factory.IncidentAsync();
        await factory.SubjectAsync();
        using var controller = factory.ClientFor("controller"); // exercise-only grants
        using var commander = factory.ClientFor("commander");

        using var exercise = await controller.GetAsync(new Uri(Url(), UriKind.Relative));
        using var deniedRead = await controller.GetAsync(new Uri(Url(realSubject), UriKind.Relative));
        using var deniedWrite = await controller.PutAsync(new Uri(Url(realSubject), UriKind.Relative), Body(Put()));
        using var allowed = await commander.GetAsync(new Uri(Url(realSubject), UriKind.Relative));

        Assert.Equal(HttpStatusCode.OK, exercise.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, deniedRead.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, deniedWrite.StatusCode);
        Assert.Equal(HttpStatusCode.OK, allowed.StatusCode);
    }

    // The read model: highest version wins, redelivery is harmless, nothing but ids is stored.
    [Fact]
    public async Task The_read_model_keeps_the_highest_version_and_ignores_older_and_repeated_events()
    {
        await using var factory = await VaultFactory.CreateAsync(infra);
        await factory.IncidentAsync(version: 3, state: "closed", closedAt: DateTimeOffset.UtcNow);
        await factory.IncidentAsync(version: 1); // older: must not reopen the incident
        await factory.IncidentAsync(version: 3, state: "closed", closedAt: DateTimeOffset.UtcNow); // redelivery
        await factory.SubjectAsync(version: 2);
        await factory.SubjectAsync(version: 1);

        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var incident = new NpgsqlCommand("SELECT state || ':' || version FROM incidents", connection);
        await using var subject = new NpgsqlCommand("SELECT version FROM subjects", connection);
        Assert.Equal("closed:3", await incident.ExecuteScalarAsync());
        Assert.Equal(2L, await subject.ExecuteScalarAsync());
    }

    [Fact]
    public async Task The_read_model_stores_ids_modes_and_versions_only()
    {
        await using var factory = await ReadyAsync(infra);

        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var columns = new NpgsqlCommand("SELECT table_name || '.' || column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('incidents', 'subjects') ORDER BY 1", connection);
        await using var reader = await columns.ExecuteReaderAsync();
        var names = new List<string>();
        while (await reader.ReadAsync())
        {
            names.Add(reader.GetString(0));
        }

        Assert.Equal(["incidents.closed_at", "incidents.incident_id", "incidents.mode", "incidents.state", "incidents.version", "subjects.incident_id", "subjects.subject_id", "subjects.version"], names);
    }

    [Fact]
    public async Task Unknown_or_unreadable_events_are_ignored()
    {
        await using var factory = await VaultFactory.CreateAsync(infra);

        await factory.ProjectAsync(VaultFactory.Envelope("sar.operations.reference-point-upserted.v1", VaultFactory.Incident, JsonSerializer.SerializeToElement(new { })));
        await factory.ProjectAsync(VaultFactory.Envelope("sar.operations.subject-upserted.v1", VaultFactory.Incident, JsonSerializer.SerializeToElement(new { garbage = true })));

        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var count = new NpgsqlCommand("SELECT (SELECT count(*) FROM subjects) + (SELECT count(*) FROM incidents)", connection);
        Assert.Equal(0L, await count.ExecuteScalarAsync());
    }

    [Fact]
    public async Task The_runtime_role_works_on_every_table_and_cannot_change_the_schema()
    {
        var suffix = Guid.NewGuid().ToString("N")[..10];
        var role = "vault_app_" + suffix;
        await using (var admin = new NpgsqlConnection(infra.AdminConnectionString))
        {
            await admin.OpenAsync();
            await using var create = new NpgsqlCommand($"CREATE ROLE \"{role}\" LOGIN PASSWORD 'rt-{suffix}'", admin);
            await create.ExecuteNonQueryAsync();
        }

        await using var factory = await VaultFactory.CreateAsync(infra, new() { ["Sar:SubjectVault:Database:RuntimeRole"] = role });
        _ = factory.Server;
        var runtime = new NpgsqlConnectionStringBuilder(factory.ConnectionString) { Username = role, Password = $"rt-{suffix}", Pooling = false }.ConnectionString;

        async Task<string?> RunAsync(string sql)
        {
            await using var connection = new NpgsqlConnection(runtime);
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

        foreach (var table in new[] { "incidents", "subjects", "sensitive_data", "outbox", "identity_users" })
        {
            Assert.Null(await RunAsync($"SELECT count(*) FROM {table}"));
            Assert.Null(await RunAsync($"DELETE FROM {table} WHERE false"));
        }

        Assert.Equal("42501", await RunAsync("CREATE TABLE should_not_exist (i int)"));
        Assert.Equal("42501", await RunAsync("DROP TABLE sensitive_data"));
    }
}
