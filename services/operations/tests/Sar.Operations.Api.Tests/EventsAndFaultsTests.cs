using System.Net;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Sar.Messaging;
using Sar.Messaging.Outbox;
using Sar.Operations.Kernel;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

[Collection("infrastructure")]
public sealed class EventsAndFaultsTests(InfrastructureFixture infra)
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(20);

    private static StringContent Body(string name = "Exercise Negev 1") =>
        new($$$"""{"name":"{{{name}}}","primaryReferencePoint":{"lat":31.01,"lon":34.95}}""", Encoding.UTF8, "application/json");

    [Fact]
    public async Task Opening_an_incident_publishes_incident_updated_with_its_stream_sequence()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        await using var bus = new NatsEventBus(Options.Create(new MessagingOptions { Url = infra.NatsUrl }), NullLogger<NatsEventBus>.Instance);
        await bus.EnsureStreamsAsync([StreamDefinition.Operations]);
        var received = Channel.CreateUnbounded<EventEnvelope>();
        using var cts = new CancellationTokenSource();
        var consumer = Task.Run(() => bus.ConsumeAsync(
            new EventConsumerOptions("OPERATIONS", "ops-test-" + Guid.NewGuid().ToString("N")[..8], ["sar.operations.incident-updated.*"]),
            (e, _) =>
            {
                received.Writer.TryWrite(e);
                return ValueTask.CompletedTask;
            },
            cts.Token));

        using var client = factory.ClientFor("ic");
        var name = "Event test " + Guid.NewGuid().ToString("N")[..6];
        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative), Body(name));
        var id = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("incidentId").GetGuid();

        EventEnvelope? envelope = null;
        using var timeout = new CancellationTokenSource(Timeout);
        while (envelope is null || envelope.IncidentId != id)
        {
            envelope = await received.Reader.ReadAsync(timeout.Token);
        }

        Assert.Equal("sar.operations.incident-updated.v1", envelope.Type);
        Assert.Equal("operations", envelope.Source);
        Assert.Equal(1, envelope.StreamSeq);
        var data = ContractSchemas.Validate("operations", "IncidentUpdatedData", envelope.Data.GetRawText());
        Assert.True(data.IsValid, string.Join("; ", data.Errors));
        Assert.Equal(name, envelope.Data.GetProperty("incident").GetProperty("name").GetString());
        Assert.Equal(15, envelope.Data.GetProperty("settings").GetProperty("noCommsAfterSec").GetDouble()); // 3 x upload interval (NFR-402)
        Assert.Equal(600, envelope.Data.GetProperty("settings").GetProperty("lostContactAfterSec").GetDouble());

        await cts.CancelAsync();
        try
        {
            await consumer;
        }
        catch (OperationCanceledException)
        {
            // stopped
        }
    }

    [Fact]
    public async Task Service_opens_incidents_while_nats_is_down_and_keeps_the_event_in_the_outbox()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra, natsUrl: "nats://127.0.0.1:1");
        using var client = factory.ClientFor("ic");

        using var response = await client.PostAsync(new Uri("/v1/incidents", UriKind.Relative), Body());
        using var ready = await client.GetAsync(new Uri("/health/ready", UriKind.Relative));

        Assert.Equal(HttpStatusCode.Created, response.StatusCode); // NFR-803: the commit does not depend on the bus
        Assert.Equal(HttpStatusCode.OK, ready.StatusCode); // readiness does not include NATS
        var unsent = await WaitForOutboxAsync(factory);
        Assert.Equal(2, unsent); // incident-updated and, since S5-08, the log entry of the opening (ADR-0021 rule 2), both in this module's outbox
    }

    private static async Task<int> WaitForOutboxAsync(OperationsFactory factory)
    {
        await using var connection = new Npgsql.NpgsqlConnection(factory.ConnectionString);
        await connection.OpenAsync();
        await using var command = new Npgsql.NpgsqlCommand("SELECT count(*) FROM incident.outbox WHERE sent_at IS NULL", connection);
        return Convert.ToInt32(await command.ExecuteScalarAsync(), System.Globalization.CultureInfo.InvariantCulture);
    }

    [Fact]
    public async Task Stream_sequence_is_contiguous_per_incident_under_concurrent_writers()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = Guid.NewGuid();

        var numbers = await Task.WhenAll(Enumerable.Range(0, 12).Select(async _ =>
        {
            await using var scope = factory.Services.CreateAsyncScope();
            var context = scope.ServiceProvider.GetRequiredService<KernelDbContext>();
            await using var transaction = await context.Database.BeginTransactionAsync();
            var n = await OperationsSequence.NextAsync(context, incident, CancellationToken.None);
            await transaction.CommitAsync();
            return n;
        }));

        Assert.Equal(Enumerable.Range(1, 12).Select(i => (long)i), numbers.Order());
        await using var read = factory.Services.CreateAsyncScope();
        Assert.Equal(12, await OperationsSequence.CurrentAsync(read.ServiceProvider.GetRequiredService<KernelDbContext>(), incident, CancellationToken.None));
        Assert.Equal(0, await OperationsSequence.CurrentAsync(read.ServiceProvider.GetRequiredService<KernelDbContext>(), Guid.NewGuid(), CancellationToken.None));
    }

    [Fact]
    public async Task Rolled_back_transaction_does_not_consume_a_sequence_number()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        var incident = Guid.NewGuid();
        await using var scope = factory.Services.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<KernelDbContext>();
        await using (var failed = await context.Database.BeginTransactionAsync())
        {
            await OperationsSequence.NextAsync(context, incident, CancellationToken.None);
            await failed.RollbackAsync();
        }

        await using var transaction = await context.Database.BeginTransactionAsync();
        var n = await OperationsSequence.NextAsync(context, incident, CancellationToken.None);
        await transaction.CommitAsync();

        Assert.Equal(1, n);
    }

    [Fact]
    public async Task Sequence_cannot_be_taken_outside_a_transaction()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra);
        await using var scope = factory.Services.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<KernelDbContext>();

        await Assert.ThrowsAsync<InvalidOperationException>(() => OperationsSequence.NextAsync(context, Guid.NewGuid(), CancellationToken.None));
    }

    [Fact]
    public async Task Invalid_incident_defaults_fail_startup_naming_the_key()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: new() { ["Sar:Operations:Incident:DefaultMode"] = "real" });

        var error = Assert.Throws<OptionsValidationException>(() => factory.CreateClient());

        Assert.Contains("Sar:Operations:Incident:DefaultMode", string.Join(' ', error.Failures), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Missing_database_configuration_fails_startup_naming_the_key()
    {
        await using var factory = await OperationsFactory.CreateAsync(infra, extra: new() { ["Sar:Operations:Database:ConnectionString"] = string.Empty });

        var error = Assert.Throws<OptionsValidationException>(() => factory.CreateClient());

        Assert.Contains("Sar:Operations:Database:ConnectionString", string.Join(' ', error.Failures), StringComparison.Ordinal);
    }
}
