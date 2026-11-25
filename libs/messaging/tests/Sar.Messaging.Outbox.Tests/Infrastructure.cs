using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Npgsql;
using Sar.Messaging.CrashProbe;
using Testcontainers.Nats;
using Testcontainers.PostgreSql;

namespace Sar.Messaging.Outbox.Tests;

/// <summary>
/// Real PostgreSQL and NATS (JetStream). In CI both are Testcontainers containers; set <c>SAR_TEST_POSTGRES</c>
/// (admin connection string) and <c>SAR_TEST_NATS_URL</c> to use servers that are already running.
/// </summary>
public sealed class InfrastructureFixture : IAsyncLifetime
{
    private PostgreSqlContainer? _postgres;
    private NatsContainer? _nats;

    public string AdminConnectionString { get; private set; } = string.Empty;

    public string NatsUrl { get; private set; } = string.Empty;

    public async Task InitializeAsync()
    {
        var pg = Environment.GetEnvironmentVariable("SAR_TEST_POSTGRES");
        if (string.IsNullOrWhiteSpace(pg))
        {
            _postgres = new PostgreSqlBuilder("postgis/postgis:17-3.5").Build();
            await _postgres.StartAsync();
            pg = _postgres.GetConnectionString();
        }

        AdminConnectionString = pg;

        var nats = Environment.GetEnvironmentVariable("SAR_TEST_NATS_URL");
        if (string.IsNullOrWhiteSpace(nats))
        {
            _nats = new NatsBuilder("nats:2.11-alpine").WithCommand("-js").Build();
            await _nats.StartAsync();
            nats = _nats.GetConnectionString();
        }

        NatsUrl = nats;
    }

    public async Task DisposeAsync()
    {
        if (_postgres is not null)
        {
            await _postgres.DisposeAsync();
        }

        if (_nats is not null)
        {
            await _nats.DisposeAsync();
        }
    }

    /// <summary>A fresh database with the service schema (state table and outbox).</summary>
    public async Task<string> CreateDatabaseAsync()
    {
        var name = "t" + Guid.NewGuid().ToString("N")[..12];
        await using (var admin = new NpgsqlConnection(AdminConnectionString))
        {
            await admin.OpenAsync();
            await using var command = new NpgsqlCommand($"CREATE DATABASE {name}", admin);
            await command.ExecuteNonQueryAsync();
        }

        var connectionString = new NpgsqlConnectionStringBuilder(AdminConnectionString) { Database = name, Pooling = false }.ConnectionString;
        await using var context = NewContext(connectionString);
        await context.Database.EnsureCreatedAsync();
        return connectionString;
    }

    public static ProbeDbContext NewContext(string connectionString) =>
        new(new DbContextOptionsBuilder<ProbeDbContext>().UseNpgsql(connectionString).Options);

    public static SchemaDbContext NewSchemaContext(string connectionString) =>
        new(new DbContextOptionsBuilder<SchemaDbContext>().UseNpgsql(connectionString).Options);

    public NatsEventBus CreateBus() =>
        new(Microsoft.Extensions.Options.Options.Create(new MessagingOptions { Url = NatsUrl }), NullLogger<NatsEventBus>.Instance);

    /// <summary>Relay over <paramref name="bus"/> and the database, driven by the tests (<c>RunOnceAsync</c>).</summary>
    public static OutboxRelay<ProbeDbContext> CreateRelay(string connectionString, IEventBus bus, OutboxRelayOptions? options = null) =>
        CreateRelay<ProbeDbContext>(connectionString, bus, null, options);

    public static OutboxRelay<TContext> CreateRelay<TContext>(string connectionString, IEventBus bus, Func<string, TContext>? unused, OutboxRelayOptions? options = null)
        where TContext : DbContext
    {
        _ = unused;
        var services = new ServiceCollection();
        services.AddDbContext<TContext>(o => o.UseNpgsql(connectionString));
        var provider = services.BuildServiceProvider();
        return new OutboxRelay<TContext>(
            provider.GetRequiredService<IServiceScopeFactory>(),
            bus,
            Microsoft.Extensions.Options.Options.Create(options ?? new OutboxRelayOptions()),
            TimeProvider.System,
            NullLogger<OutboxRelay<TContext>>.Instance);
    }
}

[CollectionDefinition("infrastructure")]
public sealed class InfrastructureTestGroup : ICollectionFixture<InfrastructureFixture>;

/// <summary>Wraps a bus and can be switched "down" (publishes throw) or made to fail every n-th publish.</summary>
public sealed class SwitchableBus(IEventBus inner) : IEventBus
{
    private int _published;

    public bool Down { get; set; }

    public int FailEvery { get; set; }

    public Task EnsureStreamsAsync(IEnumerable<StreamDefinition> streams, CancellationToken cancellationToken = default) =>
        inner.EnsureStreamsAsync(streams, cancellationToken);

    public Task ConsumeAsync(EventConsumerOptions options, Func<EventEnvelope, CancellationToken, ValueTask> handler, CancellationToken cancellationToken) =>
        inner.ConsumeAsync(options, handler, cancellationToken);

    public Task PublishAsync(EventEnvelope envelope, CancellationToken cancellationToken = default)
    {
        var n = Interlocked.Increment(ref _published);
        if (Down || (FailEvery > 0 && n % FailEvery == 0))
        {
            throw new InvalidOperationException("The bus is down (test).");
        }

        return inner.PublishAsync(envelope, cancellationToken);
    }
}

/// <summary>A bus whose publish never completes until cancelled (a server that is down while the client reconnects).</summary>
public sealed class HangingBus : IEventBus
{
    public Task EnsureStreamsAsync(IEnumerable<StreamDefinition> streams, CancellationToken cancellationToken = default) => Task.CompletedTask;

    public Task ConsumeAsync(EventConsumerOptions options, Func<EventEnvelope, CancellationToken, ValueTask> handler, CancellationToken cancellationToken) =>
        Task.Delay(Timeout.Infinite, cancellationToken);

    public Task PublishAsync(EventEnvelope envelope, CancellationToken cancellationToken = default) =>
        Task.Delay(Timeout.Infinite, cancellationToken);
}

/// <summary>A context whose tables, including the outbox, live in a schema other than <c>public</c>.</summary>
public sealed class SchemaDbContext(DbContextOptions<SchemaDbContext> options) : DbContext(options)
{
    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.HasDefaultSchema("svc");
        modelBuilder.AddOutbox();
    }
}
