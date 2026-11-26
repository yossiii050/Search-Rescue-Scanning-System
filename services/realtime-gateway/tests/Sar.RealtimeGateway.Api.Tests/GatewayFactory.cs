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
        lock (_consumers)
        {
            _consumers[options.Stream] = (options, handler);
        }

        _consumersRunning.TrySetResult();
        await options.OnStarted!(false, cancellationToken);
        try
        {
            await Task.Delay(Timeout.Infinite, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            // the host is stopping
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

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Sar:Messaging:Url"] = "nats://127.0.0.1:1", // not used: the bus is replaced
            ["Sar:RealtimeGateway:PositionBatchWindowMs"] = "50",
            ["Sar:Authorization:Development:Enabled"] = "true",
            ["Sar:Authorization:Development:Principals:viewer:0"] = "c2-operator",
            ["Sar:Authorization:Development:Principals:outsider:0"] = "trained",
        }));
        builder.ConfigureServices(services => services.Replace(ServiceDescriptor.Singleton<IEventBus>(Bus)));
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
