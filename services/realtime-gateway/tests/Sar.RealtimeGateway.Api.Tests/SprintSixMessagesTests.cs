using System.Net;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Sar.Contracts;
using Sar.RealtimeGateway.Core;
using Sar.Testing;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.RealtimeGateway.Api.Tests;

/// <summary>S6-07 (#222): team and task messages and the new participant fields (ICD-002 v0.7, ICD-004 v0.5).</summary>
#pragma warning disable CA1001 // the factory and the issuer are disposed by IAsyncLifetime
public sealed class SprintSixMessagesTests : IAsyncLifetime
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 28, 10, 0, 0, TimeSpan.Zero);
    private readonly TestTokenIssuer _tokens = new();
    private readonly GatewayFactory _factory;

    public SprintSixMessagesTests() => _factory = new GatewayFactory { Tokens = _tokens };

    public Task InitializeAsync()
    {
        _ = _factory.Server;
        return Task.CompletedTask;
    }

    public async Task DisposeAsync()
    {
        await _factory.DisposeAsync();
        _tokens.Dispose();
    }

    private static EventEnvelope Event(string type, Guid incident, long seq, object data) => new()
    {
        Id = Guid.NewGuid(),
        Type = type,
        Source = "operations",
        Time = T0,
        IncidentId = incident,
        StreamSeq = seq,
        Data = JsonSerializer.SerializeToElement(data, ContractJson.Options),
    };

    private async Task<(HubConnection Connection, Channel<JsonElement> Messages)> ConnectAsync(string role, Guid incident)
    {
        var user = Guid.NewGuid();
        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-roles-changed.v1", user, 1, roles: [role]);
        var connection = _factory.ConnectWithToken(_tokens.User(user));
        var messages = Channel.CreateUnbounded<JsonElement>();
        connection.On<JsonElement>("onMessage", message => messages.Writer.TryWrite(message));
        await connection.StartAsync();
        await _factory.KnowAsync(incident);
        await connection.InvokeAsync<JsonElement>("subscribeIncident", incident);
        return (connection, messages);
    }

    private static async Task<JsonElement> NextAsync(Channel<JsonElement> messages)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        return await messages.Reader.ReadAsync(timeout.Token);
    }

    private static void AssertValid(JsonElement message)
    {
        var validation = ContractSchemas.Validate("c2", "AnyLiveMessage", message.GetRawText());
        Assert.True(validation.IsValid, string.Join('\n', validation.Errors));
    }

    private static object TeamData(Guid incident, Guid team) => new { teamId = team, incidentId = incident, name = "Alpha", supervisionMode = "team-leader", invitations = Array.Empty<object>(), createdAt = T0, version = 1 };

    private static object TaskData(Guid incident, Guid task) => new
    {
        taskId = task,
        incidentId = incident,
        name = "North ridge",
        type = "area-scan",
        sweepWidthM = 30,
        state = "created",
        extendsBeyondSearchArea = false,
        queue = new { reason = "unassigned", since = T0 },
        assignments = Array.Empty<object>(),
        createdAt = T0,
        createdBy = "dev:ic",
        version = 1,
    };

    // AC 1: team and task messages reach a c2.view subscriber and validate against the contract.
    [Fact]
    public async Task Team_and_task_messages_are_forwarded_to_every_c2_connection_and_validate()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var (connection, messages) = await ConnectAsync("c2-no-log", incident);
        await using var keep = connection;

        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.TeamUpserted, incident, 1, TeamData(incident, Guid.NewGuid())));
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.TaskUpserted, incident, 2, TaskData(incident, Guid.NewGuid())));

        var team = await NextAsync(messages);
        var task = await NextAsync(messages);
        Assert.Equal(("team.upserted.v1", "operations", 1L), (team.GetProperty("type").GetString(), team.GetProperty("stream").GetString(), team.GetProperty("seq").GetInt64()));
        Assert.Equal(("task.upserted.v1", 2L), (task.GetProperty("type").GetString(), task.GetProperty("seq").GetInt64()));
        AssertValid(team);
        AssertValid(task);
    }

    // AC 2: personal details of a participation never reach the hub; qualification codes do (ICD-002 v0.7).
    [Fact]
    public async Task Participant_messages_carry_the_new_fields_and_never_userId_windows_or_the_accounted_for_note()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var (connection, messages) = await ConnectAsync("c2-operator", incident);
        await using var keep = connection;
        var data = new Dictionary<string, object>
        {
            ["participationId"] = Guid.NewGuid(),
            ["userId"] = Guid.NewGuid(),
            ["displayName"] = "Anna",
            ["state"] = "removed",
            ["stateChangedAt"] = T0,
            ["trustLevel"] = "casual",
            ["teamId"] = Guid.NewGuid(),
            ["isSimulated"] = true,
            ["qualifications"] = new[] { "medical" },
            ["collectionWindows"] = new[] { new { from = T0 } },
            ["endedAt"] = T0,
            ["endReason"] = "removed",
            ["accountedFor"] = new { by = "dev:ic", at = T0, note = "SECRET-NOTE" },
            ["phone"] = "+972500000000",
            ["version"] = 4,
        };

        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.ParticipationUpserted, incident, 1, data));

        var message = await NextAsync(messages);
        AssertValid(message);
        var summary = message.GetProperty("data");
        Assert.Equal("medical", summary.GetProperty("qualifications")[0].GetString());
        Assert.Equal("removed", summary.GetProperty("endReason").GetString());
        Assert.True(summary.GetProperty("isAccountedFor").GetBoolean());
        var text = message.GetRawText();
        foreach (var forbidden in new[] { "userId", "collectionWindows", "accountedFor\"", "SECRET-NOTE", "phone", "endedAt" })
        {
            Assert.DoesNotContain(forbidden, text, StringComparison.Ordinal); // NFR-702
        }
    }

    // AC 3: sequencing and resync are unchanged: a gap in the stream caused by team messages is detected like any other.
    [Fact]
    public async Task A_gap_between_team_and_task_messages_asks_the_client_to_resync()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var (connection, messages) = await ConnectAsync("c2-operator", incident);
        await using var keep = connection;

        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.TeamUpserted, incident, 1, TeamData(incident, Guid.NewGuid())));
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.TaskUpserted, incident, 3, TaskData(incident, Guid.NewGuid())));

        Assert.Equal("team.upserted.v1", (await NextAsync(messages)).GetProperty("type").GetString());
        Assert.Equal("stream.resync-required.v1", (await NextAsync(messages)).GetProperty("type").GetString());
    }
}
