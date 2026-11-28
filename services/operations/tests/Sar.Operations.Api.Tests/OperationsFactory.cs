using System.Collections.Concurrent;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Sar.Testing;

namespace Sar.Operations.Api.Tests;

[CollectionDefinition("infrastructure")]
public sealed class InfrastructureTestGroup : ICollectionFixture<InfrastructureFixture>;

/// <summary>The service started in memory against its own fresh database and the NATS server of the fixture, with development principals.</summary>
public sealed class OperationsFactory : WebApplicationFactory<Program>
{
    private readonly Dictionary<string, string?> _settings;

    private OperationsFactory(Dictionary<string, string?> settings) => _settings = settings;

    /// <param name="natsUrl">Overrides the NATS URL (for the "NATS is down" test).</param>
    public static async Task<OperationsFactory> CreateAsync(InfrastructureFixture infra, string? natsUrl = null, Dictionary<string, string?>? extra = null)
    {
        ArgumentNullException.ThrowIfNull(infra);
        var settings = new Dictionary<string, string?>
        {
            ["Sar:Operations:Database:ConnectionString"] = await infra.CreateDatabaseAsync(),
            ["Sar:Operations:Database:MigrateOnStartup"] = "true",
            ["Sar:Messaging:Url"] = natsUrl ?? infra.NatsUrl,
            ["Sar:Authorization:Development:Enabled"] = "true",
            ["Sar:Authorization:Development:Principals:ic:0"] = "incident-commander",
            ["Sar:Authorization:Development:Principals:viewer:0"] = "c2-operator",
            ["Sar:Authorization:Development:Principals:controller:0"] = "exercise-controller",
            ["Sar:Authorization:Development:Principals:casual:0"] = "casual",
            ["Sar:Authorization:Development:Principals:sim:0"] = "simulator-client",
        };
        foreach (var (key, value) in extra ?? [])
        {
            settings[key] = value;
        }

        return new OperationsFactory(settings);
    }

    /// <summary>Log entries as (category, event id), to assert on security events.</summary>
    public ConcurrentQueue<(string Category, int EventId)> Logged { get; } = new();

    public string ConnectionString => _settings["Sar:Operations:Database:ConnectionString"]!;

    public HttpClient ClientFor(string? principal)
    {
        var client = CreateClient();
        if (principal is not null)
        {
            client.DefaultRequestHeaders.Add("X-Dev-Principal", principal);
        }

        return client;
    }

    /// <summary>Tokens the service trusts instead of a Keycloak (bearer tests, S4-09). Set before the first request.</summary>
    public TestTokenIssuer? Tokens { get; set; }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(_settings));
        if (Tokens is not null)
        {
            builder.ConfigureServices(Tokens.Trust);
        }
        builder.ConfigureLogging(logging => logging.AddProvider(new CapturingProvider(Logged)));
    }
}

internal sealed class CapturingProvider(ConcurrentQueue<(string Category, int EventId)> sink) : ILoggerProvider
{
    public ILogger CreateLogger(string categoryName) => new CapturingLogger(categoryName, sink);

    public void Dispose()
    {
    }

    private sealed class CapturingLogger(string category, ConcurrentQueue<(string Category, int EventId)> sink) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            sink.Enqueue((category, eventId.Id));
    }
}
