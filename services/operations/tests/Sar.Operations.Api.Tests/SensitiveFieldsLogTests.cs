using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Sar.Contracts;
using Sar.Operations.EventLog;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.Operations.Api.Tests;

/// <summary>S5-09 (#181): the vault's sensitive-fields-changed event becomes a log entry with field names only (FR-209 AC 2, ADR-0022 rule 7).</summary>
[Collection("infrastructure")]
public sealed class SensitiveFieldsLogTests(InfrastructureFixture infra)
{
    private static readonly JsonSerializerOptions Json = ContractJson.Options;
    private const string Secret = "SECRET-VALUE-THAT-MUST-NEVER-REACH-OPERATIONS";

    private static async Task<Guid> OpenAsync(HttpClient client)
    {
        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative),
            new StringContent("""{"name":"Vault log","primaryReferencePoint":{"lat":31.01,"lon":34.95},"mode":"exercise"}""", Encoding.UTF8, "application/json"));
        return (await response.Content.ReadFromJsonAsync<IncidentSummary>(Json))!.IncidentId;
    }

    private static EventEnvelope VaultEvent(Guid incident, Guid subject, Guid? id = null, string[]? fields = null, object? extra = null) => new()
    {
        Id = id ?? Guid.NewGuid(),
        Type = SensitiveFieldsLogger.EventType,
        Source = "subject-vault",
        Time = DateTimeOffset.UtcNow,
        IncidentId = incident,
        Data = JsonSerializer.SerializeToElement(
            new Dictionary<string, object?>
            {
                ["subjectId"] = subject,
                ["incidentId"] = incident,
                ["changedFields"] = fields ?? ["sensitiveBackground", "contacts"],
                ["actor"] = "user-123",
                ["occurredAt"] = DateTimeOffset.UtcNow,
                ["version"] = 1,
                ["extra"] = extra,
            },
            Json),
    };

    private static async Task DeliverAsync(OperationsFactory factory, EventEnvelope envelope)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<SensitiveFieldsLogger>().HandleAsync(envelope, CancellationToken.None);
    }

    private static async Task<LogPage> LogAsync(HttpClient client, Guid incident) =>
        (await client.GetFromJsonAsync<LogPage>(new Uri($"/v1/incidents/{incident}/log?type=subject-sensitive-fields-changed", UriKind.Relative), Json))!;

    // AC 1.
    [Fact]
    public async Task The_entry_holds_the_field_names_and_the_actor_and_never_a_value()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var subject = Guid.NewGuid();

        // The event is malformed on purpose: an extra property carries a value. It must not be stored anywhere.
        await DeliverAsync(factory, VaultEvent(incident, subject, extra: new { sensitiveBackground = Secret, contacts = new[] { new { name = Secret } } }));

        var entry = Assert.Single((await LogAsync(client, incident)).Items);
        Assert.Equal("user-123", entry.Actor);
        Assert.Equal(["contacts", "sensitiveBackground"], entry.Data.GetProperty("changedFields").EnumerateArray().Select(f => f.GetString()!).Order());
        Assert.True(entry.Data.TryGetProperty("occurredAt", out _));
        Assert.Equal(("subject", subject), (entry.Refs[0].Kind, entry.Refs[0].Id));
        Assert.Null(entry.Text);

        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        foreach (var query in new[]
        {
            "SELECT count(*) FROM eventlog.entries WHERE data::text LIKE '%SECRET%' OR coalesce(text, '') LIKE '%SECRET%' OR refs::text LIKE '%SECRET%'",
            "SELECT count(*) FROM eventlog.outbox WHERE payload LIKE '%SECRET%'",
        })
        {
            await using var command = new NpgsqlCommand(query, connection);
            Assert.Equal(0L, await command.ExecuteScalarAsync());
        }
    }

    // AC 2.
    [Fact]
    public async Task A_redelivered_event_creates_no_duplicate_entry()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var envelope = VaultEvent(incident, Guid.NewGuid());

        await DeliverAsync(factory, envelope);
        await DeliverAsync(factory, envelope);
        await DeliverAsync(factory, envelope);
        await DeliverAsync(factory, VaultEvent(incident, Guid.NewGuid(), fields: ["contacts"])); // another event is another entry

        var items = (await LogAsync(client, incident)).Items;
        Assert.Equal(2, items.Count);
        Assert.Equal([2L, 3L], items.Select(e => e.LogSeq).Order()); // the opening is 1; one entry per distinct event
    }

    [Fact]
    public async Task The_entry_is_published_to_the_c2_through_the_outbox_like_every_entry()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        await DeliverAsync(factory, VaultEvent(incident, Guid.NewGuid()));

        await using var connection = new NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT count(*) FROM eventlog.outbox WHERE payload LIKE '%subject-sensitive-fields-changed%'", connection);
        Assert.Equal(1L, await command.ExecuteScalarAsync());
    }

    [Theory]
    [InlineData("""{"subjectId":"not a guid"}""")]
    [InlineData("""{}""")]
    public async Task An_unreadable_event_is_dropped_without_an_entry(string data)
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);
        var envelope = VaultEvent(incident, Guid.NewGuid()) with { Data = JsonDocument.Parse(data).RootElement.Clone() };

        await DeliverAsync(factory, envelope);

        Assert.Empty((await LogAsync(client, incident)).Items);
    }

    [Fact]
    public async Task An_event_with_no_changed_field_and_an_event_of_another_type_are_ignored()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        using var client = factory.ClientFor("ic");
        var incident = await OpenAsync(client);

        await DeliverAsync(factory, VaultEvent(incident, Guid.NewGuid(), fields: []));
        await DeliverAsync(factory, VaultEvent(incident, Guid.NewGuid()) with { Type = "sar.subject-vault.something-else.v1" });

        Assert.Empty((await LogAsync(client, incident)).Items);
    }
}
