using System.Collections.Concurrent;
using System.Net.Http.Headers;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Sar.Testing;

namespace Sar.Identity.Api.Tests;

[CollectionDefinition("infrastructure")]
public sealed class InfrastructureTestGroup : ICollectionFixture<InfrastructureFixture>, ICollectionFixture<KeycloakFixture>;

/// <summary>The service started in memory against a PostgreSQL database, the NATS server, and the Keycloak of the fixtures (S4-05 AC 5).</summary>
public sealed class IdentityFactory : WebApplicationFactory<Program>
{
    private readonly Dictionary<string, string?> _settings;

    public IdentityFactory(Dictionary<string, string?> settings, ConcurrentQueue<string> logs)
    {
        _settings = settings;
        Logs = logs;
    }

    /// <summary>Every log line the service wrote (message text only), to prove that no secret reaches the logs (NFR-602).</summary>
    public ConcurrentQueue<string> Logs { get; }

    public string ConnectionString => _settings["Sar:Identity:Database:ConnectionString"]!;

    public static async Task<IdentityFactory> CreateAsync(
        InfrastructureFixture infra,
        KeycloakFixture keycloak,
        string? connectionString = null,
        Dictionary<string, string?>? extra = null)
    {
        ArgumentNullException.ThrowIfNull(infra);
        ArgumentNullException.ThrowIfNull(keycloak);
        var settings = new Dictionary<string, string?>
        {
            ["Sar:Identity:Database:ConnectionString"] = connectionString ?? await infra.CreateDatabaseAsync(),
            ["Sar:Identity:Database:MigrateOnStartup"] = "true",
            ["Sar:Messaging:Url"] = infra.NatsUrl,
            ["Sar:Identity:Keycloak:BaseUrl"] = keycloak.BaseUrl,
            ["Sar:Identity:Keycloak:ClientSecret"] = keycloak.IdentityAdminClientSecret,
            ["Sar:Authorization:Bearer:Authority"] = keycloak.Issuer,
            ["Sar:Authorization:Bearer:RequireHttpsMetadata"] = "false",
            // Reconciliation runs when a test asks for it, not in the background, unless a test enables it.
            ["Sar:Identity:Reconciliation:Enabled"] = "false",
        };
        foreach (var (key, value) in extra ?? [])
        {
            settings[key] = value;
        }

        return new IdentityFactory(settings, new ConcurrentQueue<string>());
    }

    public HttpClient ClientWithToken(string token)
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        builder.UseEnvironment("Production");
        builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(_settings));
        builder.ConfigureLogging(logging => logging.AddProvider(new CapturingLoggerProvider(Logs)));
    }

    private sealed class CapturingLoggerProvider(ConcurrentQueue<string> sink) : ILoggerProvider
    {
        public ILogger CreateLogger(string categoryName) => new CapturingLogger(sink);

        public void Dispose()
        {
        }

        private sealed class CapturingLogger(ConcurrentQueue<string> sink) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state)
                where TState : notnull => null;

            public bool IsEnabled(LogLevel logLevel) => true;

            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            {
                sink.Enqueue(formatter(state, exception));
                if (exception is not null)
                {
                    sink.Enqueue(exception.ToString());
                }
            }
        }
    }
}
