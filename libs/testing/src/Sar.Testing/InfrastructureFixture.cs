using Npgsql;
using Testcontainers.Nats;
using Testcontainers.PostgreSql;
using Xunit;

namespace Sar.Testing;

/// <summary>
/// A real PostgreSQL and a real NATS server with JetStream for integration tests (ADR-0012 section 8). In CI both are Testcontainers
/// containers with the images of the Compose environment. Set <c>SAR_TEST_POSTGRES</c> (an admin connection string) and
/// <c>SAR_TEST_NATS_URL</c> to use servers that are already running, for example where Docker is not available.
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

    /// <summary>Creates an empty database (a service's own database, ADR-0002 rule 1) and returns its connection string.</summary>
    public async Task<string> CreateDatabaseAsync()
    {
        var name = "t" + Guid.NewGuid().ToString("N")[..12];
        await using var admin = new NpgsqlConnection(AdminConnectionString);
        await admin.OpenAsync();
        await using var command = new NpgsqlCommand($"CREATE DATABASE {name}", admin);
        await command.ExecuteNonQueryAsync();
        return new NpgsqlConnectionStringBuilder(AdminConnectionString) { Database = name, Pooling = false }.ConnectionString;
    }
}
