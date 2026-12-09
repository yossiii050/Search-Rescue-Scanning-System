using System.Net;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Npgsql;
using Sar.Messaging;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.SubjectVault.Api.Tests;

/// <summary>S5-10 (#182) AC 5: the read model is fed by real <c>OPERATIONS</c> events and the write is published to <c>SUBJECT_VAULT</c>, through PostgreSQL and the NATS bus.</summary>
[Collection("infrastructure")]
public sealed class BusIntegrationTests(InfrastructureFixture infra)
{
    private NatsEventBus NewBus() => new(Options.Create(new MessagingOptions { Url = infra.NatsUrl }), NullLogger<NatsEventBus>.Instance);

    private static async Task<long> CountAsync(string connectionString, string sql)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        return Convert.ToInt64(await command.ExecuteScalarAsync(), System.Globalization.CultureInfo.InvariantCulture);
    }

    private static async Task WaitAsync(Func<Task<bool>> condition, string what)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(30);
        while (!await condition())
        {
            Assert.True(DateTime.UtcNow < deadline, $"{what} did not happen within 30 seconds");
            await Task.Delay(100);
        }
    }

    [Fact]
    public async Task Operations_events_build_the_read_model_and_a_write_is_published_without_values()
    {
        var incident = Guid.NewGuid();
        var subject = Guid.NewGuid();
        await using var bus = NewBus();
        await bus.EnsureStreamsAsync([StreamDefinition.Operations, StreamDefinition.SubjectVault, StreamDefinition.Identity]);
        await using var factory = await VaultFactory.CreateAsync(infra, new() { ["Sar:Messaging:Url"] = infra.NatsUrl, ["Sar:SubjectVault:CatchUpWaitMs"] = "20000", ["Sar:SubjectVault:ConsumerRetryDelaySec"] = "0.5" });
        _ = factory.Server;

        var seen = Channel.CreateUnbounded<EventEnvelope>();
        using var cts = new CancellationTokenSource();
        var listener = Task.Run(() => bus.ConsumeAsync(
            new EventConsumerOptions("SUBJECT_VAULT", "vault-test-" + Guid.NewGuid().ToString("N")[..8], ["sar.subject-vault.sensitive-fields-changed.*"]),
            (e, _) =>
            {
                seen.Writer.TryWrite(e);
                return ValueTask.CompletedTask;
            },
            cts.Token));

        var incidentJson = JsonDocument.Parse(File.ReadAllText(Path.Combine(ContractSchemas.RepositoryRoot(), "contracts", "examples", "operations.IncidentUpdatedData.example.json"))).RootElement;
        var incidentData = System.Text.Json.Nodes.JsonNode.Parse(incidentJson.GetRawText())!.AsObject();
        incidentData["incident"]!["incidentId"] = incident.ToString();
        await bus.PublishAsync(VaultFactory.Envelope("sar.operations.incident-updated.v1", incident, JsonSerializer.SerializeToElement(incidentData)));
        await bus.PublishAsync(VaultFactory.Envelope("sar.operations.subject-upserted.v1", incident, JsonSerializer.SerializeToElement(new { subjectId = subject, incidentId = incident, displayLabel = "Unknown", hasPhoto = false, version = 1 })));

        using var client = factory.ClientFor("operator");
        using var response = await client.PutAsync(new Uri($"/v1/subjects/{subject}/sensitive", UriKind.Relative),
            new StringContent("""{"sensitiveBackground":"SECRET-FROM-BUS-TEST","contacts":[],"expectedVersion":0}""", Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode); // the request waited for the read model to catch up

        await WaitAsync(async () => await CountAsync(factory.ConnectionString, $"SELECT count(*) FROM subjects WHERE subject_id = '{subject}'") == 1, "the read model");
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var published = await seen.Reader.ReadAsync(timeout.Token);
        Assert.Equal("sar.subject-vault.sensitive-fields-changed.v1", published.Type);
        Assert.Equal(incident, published.IncidentId);
        Assert.DoesNotContain("SECRET", published.Data.GetRawText(), StringComparison.Ordinal);
        Assert.Equal("sensitiveBackground", published.Data.GetProperty("changedFields")[0].GetString());

        await cts.CancelAsync();
        try
        {
            await listener;
        }
        catch (OperationCanceledException)
        {
            // stopped
        }
    }
}
