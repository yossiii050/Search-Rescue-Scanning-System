using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Testcontainers.Nats;

namespace Sar.Messaging.Tests;

/// <summary>
/// A real NATS server with JetStream. In CI it is a Testcontainers container (the same image as Compose);
/// set <c>SAR_TEST_NATS_URL</c> to use an already running server instead (for example where Docker is not available).
/// </summary>
public sealed class NatsFixture : IAsyncLifetime
{
    private NatsContainer? _container;

    public string Url { get; private set; } = string.Empty;

    public async Task InitializeAsync()
    {
        var external = Environment.GetEnvironmentVariable("SAR_TEST_NATS_URL");
        if (!string.IsNullOrWhiteSpace(external))
        {
            Url = external;
            return;
        }

        _container = new NatsBuilder("nats:2.11-alpine").WithCommand("-js").Build();
        await _container.StartAsync();
        Url = _container.GetConnectionString();
    }

    public async Task DisposeAsync()
    {
        if (_container is not null)
        {
            await _container.DisposeAsync();
        }
    }

    public NatsEventBus CreateBus() =>
        new(Options.Create(new MessagingOptions { Url = Url }), NullLogger<NatsEventBus>.Instance);
}

[CollectionDefinition("nats")]
public sealed class NatsTestGroup : ICollectionFixture<NatsFixture>;
