using System.Text.Json;
using System.Threading.Channels;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Sar.Contracts;
using Sar.RealtimeGateway.Core;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.RealtimeGateway.Api.Tests;

public sealed class HubTests : IClassFixture<GatewayFactory>
{
    private static readonly Guid Incident = Guid.Parse("11111111-1111-4111-8111-111111111111");
    private static readonly Guid P1 = Guid.Parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1");
    private static readonly DateTimeOffset T0 = new(2026, 11, 26, 10, 0, 0, TimeSpan.Zero);
    private readonly GatewayFactory _factory;

    public HubTests(GatewayFactory factory)
    {
        _factory = factory;
        _ = factory.Server; // starts the host and its consumers
    }

    private static EventEnvelope Reports(long seq, Guid incident) => new()
    {
        Id = Guid.NewGuid(),
        Type = ConsumedEvents.ReportsAccepted,
        Source = "telemetry",
        Time = T0,
        IncidentId = incident,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(
            new ReportsAcceptedData
            {
                ParticipationId = P1,
                SourceId = "sim-1",
                SourceType = "simulator",
                PrecisionClass = "high",
                Reports = [new AcceptedReport { Seq = 1, DeviceTime = T0, Lat = 31.77, Lon = 35.21, HorizontalAccuracyM = 5, ReceivedAt = T0.AddSeconds(1), LowAccuracy = false }],
            },
            ContractJson.Options),
    };

    private static (HubConnection Connection, Channel<JsonElement> Messages) Listen(HubConnection connection)
    {
        var channel = Channel.CreateUnbounded<JsonElement>();
        connection.On<JsonElement>("onMessage", message => channel.Writer.TryWrite(message));
        return (connection, channel);
    }

    private static async Task<JsonElement> NextAsync(Channel<JsonElement> messages)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        return await messages.Reader.ReadAsync(timeout.Token);
    }

    private async Task<(HubConnection Connection, Channel<JsonElement> Messages)> SubscribedAsync(Guid incident, string principal = "viewer")
    {
        var (connection, messages) = Listen(_factory.Connect(principal));
        await connection.StartAsync();
        await connection.InvokeAsync<JsonElement>("subscribeIncident", incident);
        return (connection, messages);
    }

    [Fact]
    public async Task Subscribe_returns_the_current_sequences_and_the_server_time()
    {
        await _factory.Bus.WaitForConsumerAsync("TELEMETRY");
        var incident = Guid.NewGuid();
        await _factory.Bus.DeliverAsync("TELEMETRY", Reports(41, incident));
        await using var connection = _factory.Connect("viewer");
        await connection.StartAsync();

        var result = await connection.InvokeAsync<JsonElement>("subscribeIncident", incident);

        Assert.Equal(41, result.GetProperty("streams").GetProperty("telemetry").GetInt64());
        Assert.Equal(0, result.GetProperty("streams").GetProperty("operations").GetInt64());
        Assert.Equal(0, result.GetProperty("streams").GetProperty("coverage").GetInt64());
        Assert.True(DateTimeOffset.TryParse(result.GetProperty("serverTime").GetString(), out var serverTime));
        Assert.InRange(serverTime, DateTimeOffset.UtcNow.AddMinutes(-1), DateTimeOffset.UtcNow.AddMinutes(1));
        Assert.True(ContractSchemas.Validate("c2", "SubscribeIncidentResult", result.GetRawText()).IsValid);
    }

    [Fact]
    public async Task Subscription_without_c2_view_is_rejected_with_the_reason_code_and_unauthenticated_connections_are_refused()
    {
        await using var outsider = _factory.Connect("outsider");
        await outsider.StartAsync();

        var denied = await Assert.ThrowsAsync<HubException>(() => outsider.InvokeAsync<JsonElement>("subscribeIncident", Incident));
        Assert.Contains("capability.missing", denied.Message, StringComparison.Ordinal);

        await using var anonymous = _factory.Connect(null);
        await Assert.ThrowsAnyAsync<Exception>(async () =>
        {
            // The hub refuses an unauthenticated connection when it connects (it is closed at once), and every method with the same reason.
            await anonymous.StartAsync();
            await anonymous.InvokeAsync<JsonElement>("subscribeIncident", Incident);
        });
    }

    [Fact]
    public async Task Two_connections_receive_the_same_valid_message_and_other_incidents_are_not_delivered()
    {
        await _factory.Bus.WaitForConsumerAsync("TELEMETRY");
        var incident = Guid.NewGuid();
        var (first, firstMessages) = await SubscribedAsync(incident);
        var (second, secondMessages) = await SubscribedAsync(incident);
        var (third, thirdMessages) = await SubscribedAsync(Guid.NewGuid());
        await using var keep1 = first;
        await using var keep2 = second;
        await using var keep3 = third;

        await _factory.Bus.DeliverAsync("TELEMETRY", Reports(1, incident));

        var a = await NextAsync(firstMessages);
        var b = await NextAsync(secondMessages);
        Assert.Equal(a.GetRawText(), b.GetRawText()); // FR-708: the same message for every C2
        Assert.Equal("participant.positions.v1", a.GetProperty("type").GetString());
        Assert.Equal(1, a.GetProperty("seq").GetInt64());
        var validation = ContractSchemas.Validate("c2", "AnyLiveMessage", a.GetRawText());
        Assert.True(validation.IsValid, string.Join('\n', validation.Errors));
        Assert.False(thirdMessages.Reader.TryRead(out var none), none.ToString());
    }

    [Fact]
    public async Task After_unsubscribe_no_more_messages_arrive()
    {
        await _factory.Bus.WaitForConsumerAsync("TELEMETRY");
        var incident = Guid.NewGuid();
        var (connection, messages) = await SubscribedAsync(incident);
        await using var keep = connection;
        await connection.InvokeAsync("unsubscribeIncident", incident);

        // A second, subscribed connection is the barrier: when its message has arrived, delivery to the incident's group is over.
        var (witness, witnessMessages) = await SubscribedAsync(incident);
        await using var keepWitness = witness;
        await _factory.Bus.DeliverAsync("TELEMETRY", Reports(1, incident));
        await NextAsync(witnessMessages);

        Assert.False(messages.Reader.TryRead(out var none), none.ToString());
    }

    [Fact]
    public async Task A_consumer_restart_sends_resync_required_to_the_subscribed_clients_and_a_gap_does_too()
    {
        await _factory.Bus.WaitForConsumerAsync("TELEMETRY");
        var incident = Guid.NewGuid();
        var (connection, messages) = await SubscribedAsync(incident);
        await using var keep = connection;

        await _factory.Bus.RestartAsync("TELEMETRY");
        var restart = await NextAsync(messages);
        Assert.Equal("stream.resync-required.v1", restart.GetProperty("type").GetString());
        Assert.Equal("telemetry", restart.GetProperty("data").GetProperty("stream").GetString());
        Assert.False(restart.TryGetProperty("seq", out _));
        Assert.True(ContractSchemas.Validate("c2", "AnyLiveMessage", restart.GetRawText()).IsValid);

        await _factory.Bus.DeliverAsync("TELEMETRY", Reports(1, incident));
        await NextAsync(messages);
        await _factory.Bus.DeliverAsync("TELEMETRY", Reports(5, incident)); // 2..4 never arrived
        var gap = await NextAsync(messages);
        Assert.Equal("stream.resync-required.v1", gap.GetProperty("type").GetString());
        Assert.Equal("participant.positions.v1", (await NextAsync(messages)).GetProperty("type").GetString());
    }

    [Fact]
    public async Task The_consumers_start_at_new_events_with_their_own_name_for_each_gateway_instance()
    {
        await _factory.Bus.WaitForConsumerAsync("TELEMETRY");
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");

        var telemetry = _factory.Bus.OptionsOf("TELEMETRY");
        var operations = _factory.Bus.OptionsOf("OPERATIONS");

        Assert.True(telemetry.DeliverNewOnly && operations.DeliverNewOnly);
        Assert.StartsWith("realtime-gateway-telemetry-", telemetry.Durable, StringComparison.Ordinal);
        Assert.StartsWith("realtime-gateway-operations-", operations.Durable, StringComparison.Ordinal);
        Assert.NotNull(telemetry.InactiveThreshold);
    }
}
