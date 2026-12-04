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

/// <summary>S5-12 (#184): subject, reference point, and log messages; recipients of the log; the incident lookup (ICD-002 v0.6, OQ-035).</summary>
#pragma warning disable CA1001 // the factory and the issuer are disposed by IAsyncLifetime
public sealed class SprintFiveMessagesTests : IAsyncLifetime
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 27, 10, 0, 0, TimeSpan.Zero);
    private readonly TestTokenIssuer _tokens = new();
    private readonly GatewayFactory _factory;

    public SprintFiveMessagesTests() => _factory = new GatewayFactory { Tokens = _tokens };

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

    private static object SubjectData(Guid incident, Guid subject) => new { subjectId = subject, incidentId = incident, displayLabel = "Unknown", hasPhoto = false, version = 1 };

    private static object PointData(Guid incident) => new { referencePointId = Guid.NewGuid(), incidentId = incident, type = "pls", location = new { lat = 31.0, lon = 34.9 }, isPrimary = false, version = 1 };

    private static object LogData(Guid incident, long logSeq) => new { entryId = Guid.NewGuid(), incidentId = incident, logSeq, serverTime = T0, actor = "dev:ic", type = "subject-added", refs = Array.Empty<object>(), data = new { displayLabel = "Unknown" } };

    private static object ParticipantData(Guid participation, long version) => new { participationId = participation, displayName = "Anna", state = "joined", stateChangedAt = T0, trustLevel = "trained", isSimulated = true, collectionWindows = Array.Empty<object>(), version };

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

    // AC 3: the messages validate against c2-realtime.v1.yaml.
    [Fact]
    public async Task Subject_and_reference_point_messages_are_forwarded_to_every_c2_connection_and_validate()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var (connection, messages) = await ConnectAsync("c2-no-log", incident);
        await using var keep = connection;

        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.SubjectUpserted, incident, 1, SubjectData(incident, Guid.NewGuid())));
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.ReferencePointUpserted, incident, 2, PointData(incident)));

        var subject = await NextAsync(messages);
        var point = await NextAsync(messages);
        Assert.Equal(("subject.updated.v1", "operations", 1L), (subject.GetProperty("type").GetString(), subject.GetProperty("stream").GetString(), subject.GetProperty("seq").GetInt64()));
        Assert.Equal(("reference-point.upserted.v1", 2L), (point.GetProperty("type").GetString(), point.GetProperty("seq").GetInt64()));
        AssertValid(subject);
        AssertValid(point);
    }

    // AC 4: no sensitive subject field ever passes the gateway.
    [Fact]
    public async Task A_sensitive_property_in_a_subject_event_never_reaches_a_client()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var (connection, messages) = await ConnectAsync("c2-operator", incident);
        await using var keep = connection;
        var poisoned = new Dictionary<string, object>
        {
            ["subjectId"] = Guid.NewGuid(),
            ["incidentId"] = incident,
            ["displayLabel"] = "Unknown",
            ["hasPhoto"] = false,
            ["version"] = 1,
            ["sensitiveBackground"] = "SECRET-BACKGROUND",
            ["contacts"] = new[] { new { name = "SECRET-CONTACT" } },
        };

        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.SubjectUpserted, incident, 1, poisoned));

        var text = (await NextAsync(messages)).GetRawText();
        Assert.DoesNotContain("SECRET", text, StringComparison.Ordinal);
        Assert.DoesNotContain("sensitiveBackground", text, StringComparison.Ordinal);
        Assert.DoesNotContain("contacts", text, StringComparison.Ordinal);
    }

    // AC 2: a connection without log.view never receives a log message.
    [Fact]
    public async Task Log_messages_reach_holders_of_log_view_only_and_nobody_sees_a_false_gap()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var participation = Guid.NewGuid();
        var (reader, readerMessages) = await ConnectAsync("c2-operator", incident);
        var (watcher, watcherMessages) = await ConnectAsync("c2-no-log", incident);
        await using var keepReader = reader;
        await using var keepWatcher = watcher;

        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.ParticipationUpserted, incident, 1, ParticipantData(participation, 1)));
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.LogEntryAppended, incident, 2, LogData(incident, 1)));
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.ParticipationUpserted, incident, 3, ParticipantData(participation, 2)));

        var first = await NextAsync(readerMessages);
        var log = await NextAsync(readerMessages);
        var third = await NextAsync(readerMessages);
        Assert.Equal(["participant.upserted.v1", "log.entry-added.v1", "participant.upserted.v1"], new[] { first, log, third }.Select(m => m.GetProperty("type").GetString()));
        AssertValid(log);
        Assert.Equal(1, log.GetProperty("data").GetProperty("logSeq").GetInt64());

        var watched1 = await NextAsync(watcherMessages);
        var watched3 = await NextAsync(watcherMessages);
        Assert.Equal(1, watched1.GetProperty("seq").GetInt64());
        // The watcher never got sequence 2; the next message covers it, so the client applies it without a gap (ICD-002 section 2.2 rule 6).
        Assert.Equal((3L, 2L), (watched3.GetProperty("seq").GetInt64(), watched3.GetProperty("fromSeq").GetInt64()));
        Assert.False(watcherMessages.Reader.TryRead(out var extra), extra.ToString());
    }

    [Fact]
    public async Task A_user_who_loses_log_view_stops_receiving_log_messages_and_keeps_the_connection()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var user = Guid.NewGuid();
        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-roles-changed.v1", user, 1, roles: ["c2-operator"]);
        await using var connection = _factory.ConnectWithToken(_tokens.User(user));
        var messages = Channel.CreateUnbounded<JsonElement>();
        connection.On<JsonElement>("onMessage", message => messages.Writer.TryWrite(message));
        await connection.StartAsync();
        await _factory.KnowAsync(incident);
        await connection.InvokeAsync<JsonElement>("subscribeIncident", incident);
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.LogEntryAppended, incident, 1, LogData(incident, 1)));
        Assert.Equal("log.entry-added.v1", (await NextAsync(messages)).GetProperty("type").GetString());

        await _factory.Bus.DeliverIdentityAsync("sar.identity.user-roles-changed.v1", user, 2, roles: ["c2-no-log"]);
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.LogEntryAppended, incident, 2, LogData(incident, 2)));
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.SubjectUpserted, incident, 3, SubjectData(incident, Guid.NewGuid())));

        var next = await NextAsync(messages); // the subject message: the log message in between was not delivered
        Assert.Equal("subject.updated.v1", next.GetProperty("type").GetString());
        // The restricted messages 1 and 2 are covered together (S7-08: a mixed run of restricted messages must not leave a gap for a connection that got none of them).
        Assert.Equal(1, next.GetProperty("fromSeq").GetInt64());
        Assert.Equal(HubConnectionState.Connected, connection.State);
    }

    [Fact]
    public async Task A_user_without_log_view_who_subscribes_is_not_in_the_log_group()
    {
        await _factory.Bus.WaitForConsumerAsync("OPERATIONS");
        var incident = Guid.NewGuid();
        var (connection, messages) = await ConnectAsync("c2-no-log", incident);
        await using var keep = connection;

        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.LogEntryAppended, incident, 1, LogData(incident, 1)));
        await _factory.Bus.DeliverAsync("OPERATIONS", Event(ConsumedEvents.SubjectUpserted, incident, 2, SubjectData(incident, Guid.NewGuid())));

        Assert.Equal("subject.updated.v1", (await NextAsync(messages)).GetProperty("type").GetString());
    }

    // ---- the incident lookup (D10, OQ-035) ----

    private sealed class StubOperations : IAsyncDisposable
    {
        private readonly WebApplication _app;
        public int TokenRequests;
        public int Lookups;
        public HashSet<Guid> Known { get; } = [];
        public bool Reject401Once { get; set; }
        public TimeSpan Delay { get; set; }
        public string? LastAuthorization { get; private set; }

        private StubOperations(WebApplication app, Uri address)
        {
            _app = app;
            Address = address;
        }

        public Uri Address { get; }

        public static async Task<StubOperations> StartAsync()
        {
            var builder = WebApplication.CreateBuilder();
            builder.Logging.ClearProviders();
            builder.WebHost.ConfigureKestrel(kestrel => kestrel.Listen(IPAddress.Loopback, 0));
            var app = builder.Build();
            StubOperations? stub = null;
            app.MapPost("/token", async (HttpContext http) =>
            {
                Interlocked.Increment(ref stub!.TokenRequests);
                var form = await http.Request.ReadFormAsync();
                return form["client_id"] == "realtime-gateway" && form["client_secret"] == "secret" && form["grant_type"] == "client_credentials"
                    ? Results.Json(new { access_token = $"tok-{stub.TokenRequests}", expires_in = 300 })
                    : Results.Unauthorized();
            });
            app.MapGet("/v1/incidents/{id:guid}", async (Guid id, HttpContext http) =>
            {
                Interlocked.Increment(ref stub!.Lookups);
                stub.LastAuthorization = http.Request.Headers.Authorization.ToString();
                if (stub.Delay > TimeSpan.Zero)
                {
                    await Task.Delay(stub.Delay, http.RequestAborted);
                }

                if (stub.Reject401Once)
                {
                    stub.Reject401Once = false;
                    return Results.Unauthorized();
                }

                return stub.Known.Contains(id) ? Results.Json(new { }) : Results.NotFound();
            });
            await app.StartAsync();
            var address = new Uri(app.Urls.First());
            stub = new StubOperations(app, address);
            return stub;
        }

        public async ValueTask DisposeAsync()
        {
            await _app.StopAsync();
            await _app.DisposeAsync();
        }
    }

    private GatewayFactory FactoryWithLookup(StubOperations stub, int timeoutMs = 2000) => new()
    {
        Tokens = _tokens,
        Configure = config =>
        {
            config["Sar:RealtimeGateway:IncidentLookupWaitMs"] = "50";
            config["Sar:RealtimeGateway:Lookup:OperationsBaseUrl"] = stub.Address.ToString();
            config["Sar:RealtimeGateway:Lookup:TokenEndpoint"] = new Uri(stub.Address, "/token").ToString();
            config["Sar:RealtimeGateway:Lookup:ClientSecret"] = "secret";
            config["Sar:RealtimeGateway:Lookup:TimeoutMs"] = timeoutMs.ToString(System.Globalization.CultureInfo.InvariantCulture);
        },
    };

    private static async Task<(Guid User, string Token)> OperatorAsync(GatewayFactory factory, TestTokenIssuer tokens)
    {
        var user = Guid.NewGuid();
        await factory.Bus.DeliverIdentityAsync("sar.identity.user-roles-changed.v1", user, 1, roles: ["c2-operator"]);
        return (user, tokens.User(user));
    }

    // AC 1: a user subscribes to an incident whose events have aged out of the stream.
    [Fact]
    public async Task An_incident_that_aged_out_of_the_stream_is_found_through_operations_with_the_gateway_client_and_then_cached()
    {
        await using var stub = await StubOperations.StartAsync();
        var aged = Guid.NewGuid();
        stub.Known.Add(aged);
        await using var factory = FactoryWithLookup(stub);
        _ = factory.Server;
        var (_, token) = await OperatorAsync(factory, _tokens);
        await using var connection = factory.ConnectWithToken(token);
        await connection.StartAsync();

        var first = await connection.InvokeAsync<JsonElement>("subscribeIncident", aged);
        var again = await connection.InvokeAsync<JsonElement>("subscribeIncident", aged);

        Assert.True(ContractSchemas.Validate("c2", "SubscribeIncidentResult", first.GetRawText()).IsValid);
        Assert.True(ContractSchemas.Validate("c2", "SubscribeIncidentResult", again.GetRawText()).IsValid);
        Assert.Equal(1, stub.Lookups); // the second subscription is answered from the cache
        Assert.Equal(1, stub.TokenRequests);
        Assert.Equal("Bearer tok-1", stub.LastAuthorization);
    }

    [Fact]
    public async Task An_incident_operations_does_not_know_is_not_found_and_a_refused_or_slow_operations_is_lookup_unavailable()
    {
        await using var stub = await StubOperations.StartAsync();
        await using var factory = FactoryWithLookup(stub, timeoutMs: 300);
        _ = factory.Server;
        var (_, token) = await OperatorAsync(factory, _tokens);
        await using var connection = factory.ConnectWithToken(token);
        await connection.StartAsync();

        var missing = await Assert.ThrowsAsync<Microsoft.AspNetCore.SignalR.HubException>(() => connection.InvokeAsync<JsonElement>("subscribeIncident", Guid.NewGuid()));
        stub.Delay = TimeSpan.FromSeconds(3);
        var slow = await Assert.ThrowsAsync<Microsoft.AspNetCore.SignalR.HubException>(() => connection.InvokeAsync<JsonElement>("subscribeIncident", Guid.NewGuid()));

        Assert.Contains("incident.not-found", missing.Message, StringComparison.Ordinal);
        Assert.Contains("incident.lookup-unavailable", slow.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_lookup_refused_with_401_is_unavailable_and_the_next_one_fetches_a_new_token()
    {
        await using var stub = await StubOperations.StartAsync();
        var id = Guid.NewGuid();
        stub.Known.Add(id);
        stub.Reject401Once = true;
        await using var factory = FactoryWithLookup(stub);
        _ = factory.Server;
        var (_, token) = await OperatorAsync(factory, _tokens);
        await using var connection = factory.ConnectWithToken(token);
        await connection.StartAsync();

        var refused = await Assert.ThrowsAsync<Microsoft.AspNetCore.SignalR.HubException>(() => connection.InvokeAsync<JsonElement>("subscribeIncident", id));
        var retried = await connection.InvokeAsync<JsonElement>("subscribeIncident", id);

        Assert.Contains("incident.lookup-unavailable", refused.Message, StringComparison.Ordinal);
        Assert.True(ContractSchemas.Validate("c2", "SubscribeIncidentResult", retried.GetRawText()).IsValid);
        Assert.Equal(2, stub.TokenRequests);
        Assert.Equal("Bearer tok-2", stub.LastAuthorization);
    }

    [Fact]
    public async Task Without_a_configured_lookup_an_unknown_incident_is_not_found_as_before()
    {
        var (_, token) = await OperatorAsync(_factory, _tokens);
        await using var connection = _factory.ConnectWithToken(token);
        await connection.StartAsync();

        var error = await Assert.ThrowsAsync<Microsoft.AspNetCore.SignalR.HubException>(() => connection.InvokeAsync<JsonElement>("subscribeIncident", Guid.NewGuid()));

        Assert.Contains("incident.not-found", error.Message, StringComparison.Ordinal);
    }
}
