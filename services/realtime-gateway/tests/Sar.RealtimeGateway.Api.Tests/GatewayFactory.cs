using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Sar.Messaging;

namespace Sar.RealtimeGateway.Api.Tests;

/// <summary>An in-memory bus: a test starts a consumer and delivers events to its handler, as the bus would.</summary>
public sealed class FakeEventBus : IEventBus
{
    private readonly Dictionary<string, (EventConsumerOptions Options, Func<EventEnvelope, CancellationToken, ValueTask> Handler)> _consumers = [];
    private readonly TaskCompletionSource _consumersRunning = new(TaskCreationOptions.RunContinuationsAsynchronously);

    public Task PublishAsync(EventEnvelope envelope, CancellationToken cancellationToken = default) => Task.CompletedTask;

    public Task EnsureStreamsAsync(IEnumerable<StreamDefinition> streams, CancellationToken cancellationToken = default) => Task.CompletedTask;

    public async Task ConsumeAsync(EventConsumerOptions options, Func<EventEnvelope, CancellationToken, ValueTask> handler, CancellationToken cancellationToken)
    {
        if (options.Durable.StartsWith("realtime-gateway-incidents-", StringComparison.Ordinal))
        {
            _incidents = handler;
        }
        else if (options.Durable.StartsWith("realtime-gateway-participations-", StringComparison.Ordinal))
        {
            _participations = handler;
        }
        else if (options.Durable.StartsWith("realtime-gateway-field-", StringComparison.Ordinal))
        {
            _field = handler;
        }
        else if (options.Durable.StartsWith("realtime-gateway-identity-", StringComparison.Ordinal))
        {
            _identity = handler;
        }
        else
        {
            lock (_consumers)
            {
                _consumers[options.Stream] = (options, handler);
            }

            _consumersRunning.TrySetResult();
            await options.OnStarted!(false, cancellationToken);
        }

        try
        {
            await Task.Delay(Timeout.Infinite, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            // the host is stopping
        }
    }

    private Func<EventEnvelope, CancellationToken, ValueTask>? _participations;
    private Func<EventEnvelope, CancellationToken, ValueTask>? _field;
    private Func<EventEnvelope, CancellationToken, ValueTask>? _incidents;
    private Func<EventEnvelope, CancellationToken, ValueTask>? _identity;

    /// <summary>Delivers an <c>incident-updated</c> event to the incident catalog of the gateway (it learns which incidents exist).</summary>
    public async ValueTask DeliverIncidentAsync(Guid incidentId, string? mode = null)
    {
        await WaitForAsync(() => _incidents is not null);
        await _incidents!(
            new EventEnvelope
            {
                Id = Guid.NewGuid(),
                Type = "sar.operations.incident-updated.v1",
                Source = "operations",
                Time = DateTimeOffset.UtcNow,
                IncidentId = incidentId,
                Data = mode is null ? System.Text.Json.JsonSerializer.SerializeToElement(new { }) : System.Text.Json.JsonSerializer.SerializeToElement(new { incident = new { mode } }),
            },
            CancellationToken.None);
    }

    /// <summary>Delivers a <c>participation-upserted</c> event to the participation catalog of the gateway (<c>/hubs/field</c> authorizes against it).</summary>
    public async ValueTask DeliverParticipationAsync(Guid incidentId, Guid participationId, bool isSimulated, Guid? userId)
    {
        await WaitForAsync(() => _participations is not null);
        await _participations!(
            new EventEnvelope
            {
                Id = Guid.NewGuid(),
                Type = "sar.operations.participation-upserted.v1",
                Source = "operations",
                Time = DateTimeOffset.UtcNow,
                IncidentId = incidentId,
                Data = System.Text.Json.JsonSerializer.SerializeToElement(
                    new Sar.Contracts.ParticipationUpsertedData
                    {
                        ParticipationId = participationId,
                        UserId = userId,
                        DisplayName = "Searcher",
                        State = "scanning",
                        StateChangedAt = DateTimeOffset.UtcNow,
                        TrustLevel = "trained",
                        IsSimulated = isSimulated,
                        CollectionWindows = [],
                        Version = 1,
                    },
                    Sar.Contracts.ContractJson.Options),
            },
            CancellationToken.None);
    }

    /// <summary>Delivers a <c>downlink-enqueued</c> event to the field push consumer.</summary>
    public async ValueTask DeliverDownlinkAsync(EventEnvelope envelope)
    {
        await WaitForAsync(() => _field is not null);
        await _field!(envelope, CancellationToken.None);
    }

    /// <summary>Delivers a user event to the identity consumer of the gateway (as the <c>IDENTITY</c> stream does).</summary>
    public async ValueTask DeliverIdentityAsync(string type, Guid userId, long version, string status = "active", string[]? roles = null)
    {
        await WaitForAsync(() => _identity is not null);
        await _identity!(
            new EventEnvelope
            {
                Id = Guid.NewGuid(),
                Type = type,
                Source = "identity",
                Time = DateTimeOffset.UtcNow,
                Data = System.Text.Json.JsonSerializer.SerializeToElement(new { userId, version, status, globalRoles = roles ?? [], qualificationCodes = Array.Empty<string>(), trustLevel = "casual", displayName = "Test" }, EventEnvelope.Json),
            },
            CancellationToken.None);
    }

    private static async Task WaitForAsync(Func<bool> ready)
    {
        for (var i = 0; i < 200 && !ready(); i++)
        {
            await Task.Delay(25);
        }

        if (!ready())
        {
            throw new TimeoutException("The consumer did not start.");
        }
    }

    public async Task WaitForConsumerAsync(string stream)
    {
        for (var i = 0; i < 200; i++)
        {
            lock (_consumers)
            {
                if (_consumers.ContainsKey(stream))
                {
                    return;
                }
            }

            await Task.Delay(25);
        }

        throw new TimeoutException($"No consumer of {stream} started.");
    }

    public ValueTask DeliverAsync(string stream, EventEnvelope envelope)
    {
        lock (_consumers)
        {
            return _consumers[stream].Handler(envelope, CancellationToken.None);
        }
    }

    /// <summary>The consumer was re-established after a connection loss (what <c>NatsEventBus</c> does).</summary>
    public ValueTask RestartAsync(string stream)
    {
        lock (_consumers)
        {
            return _consumers[stream].Options.OnStarted!(true, CancellationToken.None);
        }
    }

    public EventConsumerOptions OptionsOf(string stream)
    {
        lock (_consumers)
        {
            return _consumers[stream].Options;
        }
    }
}

/// <summary>The gateway started in memory with a fake bus and the development principals.</summary>
public sealed class GatewayFactory : WebApplicationFactory<Program>
{
    public FakeEventBus Bus { get; } = new();

    /// <summary>Makes the gateway know the incident (FR-119: a subscription needs an existing incident).</summary>
    public ValueTask KnowAsync(Guid incidentId) => Bus.DeliverIncidentAsync(incidentId);

    /// <summary>Extra configuration of a test, applied after the defaults.</summary>
    public Action<Dictionary<string, string?>>? Configure { get; set; }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        builder.UseEnvironment("Development");
        if (Tokens is not null)
        {
            builder.ConfigureServices(Tokens.Trust);
        }

        builder.ConfigureAppConfiguration((_, config) =>
        {
            var settings = new Dictionary<string, string?>(Tokens is null ? [] : Sar.Testing.TestTokenIssuer.Settings)
            {
                ["Sar:Messaging:Url"] = "nats://127.0.0.1:1", // not used: the bus is replaced
                ["Sar:RealtimeGateway:PositionBatchWindowMs"] = "50",
                ["Sar:RealtimeGateway:IncidentLookupWaitMs"] = "1500",
                ["Sar:Authorization:Development:Enabled"] = Tokens is null ? "true" : "false",
                ["Sar:Authorization:Development:Principals:viewer:0"] = "c2-operator",
                ["Sar:Authorization:Development:Principals:outsider:0"] = "trained",
                // A bundle that may watch an incident but not read its log (FR-906): the recipients rule of ICD-002 section 2.2 rule 6.
                ["Sar:Authorization:Bundles:c2-no-log:0:Capability"] = "c2.view",
            };
            Configure?.Invoke(settings);
            config.AddInMemoryCollection(settings);
        });
        builder.ConfigureServices(services => services.Replace(ServiceDescriptor.Singleton<IEventBus>(Bus)));
    }

    /// <summary>Tokens the gateway trusts (bearer tests, S4-10). Set before the first connection; the development principals are then switched off.</summary>
    public Sar.Testing.TestTokenIssuer? Tokens { get; set; }

    /// <summary>A SignalR connection that presents <paramref name="token"/> as <c>access_token</c>, the way a browser does.</summary>
    public HubConnection ConnectWithToken(string? token)
    {
        var server = Server;
        return new HubConnectionBuilder()
            .WithUrl(new Uri(server.BaseAddress, "/hubs/c2"), options =>
            {
                options.Transports = HttpTransportType.WebSockets;
                options.HttpMessageHandlerFactory = _ => server.CreateHandler();
                if (token is not null)
                {
                    options.AccessTokenProvider = () => Task.FromResult<string?>(token);
                }

                options.WebSocketFactory = (context, cancel) =>
                {
                    var uri = token is null ? context.Uri : new UriBuilder(context.Uri) { Query = $"{context.Uri.Query.TrimStart('?')}&access_token={Uri.EscapeDataString(token)}" }.Uri;
                    return new ValueTask<System.Net.WebSockets.WebSocket>(server.CreateWebSocketClient().ConnectAsync(uri, cancel));
                };
            })
            .Build();
    }

    /// <summary>A connection to <c>/hubs/field</c> that presents <paramref name="token"/> as <c>access_token</c>.</summary>
    public HubConnection ConnectFieldWithToken(string token)
    {
        var server = Server;
        return new HubConnectionBuilder()
            .WithUrl(new Uri(server.BaseAddress, "/hubs/field"), options =>
            {
                options.Transports = HttpTransportType.WebSockets;
                options.HttpMessageHandlerFactory = _ => server.CreateHandler();
                options.AccessTokenProvider = () => Task.FromResult<string?>(token);
                options.WebSocketFactory = (context, cancel) =>
                {
                    var uri = new UriBuilder(context.Uri) { Query = $"{context.Uri.Query.TrimStart('?')}&access_token={Uri.EscapeDataString(token)}" }.Uri;
                    return new ValueTask<System.Net.WebSockets.WebSocket>(server.CreateWebSocketClient().ConnectAsync(uri, cancel));
                };
            })
            .Build();
    }

    /// <summary>A SignalR connection over WebSockets (the token travels as <c>access_token</c>, as a browser sends it).</summary>
    public HubConnection Connect(string? principal)
    {
        var server = Server;
        return new HubConnectionBuilder()
            .WithUrl(new Uri(server.BaseAddress, "/hubs/c2"), options =>
            {
                options.Transports = HttpTransportType.WebSockets;
                options.HttpMessageHandlerFactory = _ => server.CreateHandler();
                if (principal is not null)
                {
                    options.AccessTokenProvider = () => Task.FromResult<string?>($"dev:{principal}"); // the negotiate request
                }

                // A browser cannot set headers on a WebSocket: the client sends the token as the access_token query parameter.
                options.WebSocketFactory = (context, token) =>
                {
                    var uri = principal is null ? context.Uri : new UriBuilder(context.Uri) { Query = $"{context.Uri.Query.TrimStart('?')}&access_token=dev:{principal}" }.Uri;
                    return new ValueTask<System.Net.WebSockets.WebSocket>(server.CreateWebSocketClient().ConnectAsync(uri, token));
                };
            })
            .Build();
    }
}
