using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Sar.Testing;

namespace Sar.Telemetry.Api.Tests;

[CollectionDefinition("infrastructure")]
public sealed class InfrastructureTestGroup : ICollectionFixture<InfrastructureFixture>;

/// <summary>The service started in memory against a database and the NATS server of the fixture.</summary>
public sealed class TelemetryFactory : WebApplicationFactory<Program>
{
    private readonly Dictionary<string, string?> _settings;

    private readonly TimeProvider? _time;

    private TelemetryFactory(Dictionary<string, string?> settings, TimeProvider? time)
    {
        _settings = settings;
        _time = time;
    }

    public static TelemetryFactory Create(string connectionString, string natsUrl, Dictionary<string, string?>? extra = null, TimeProvider? time = null)
    {
        var settings = new Dictionary<string, string?>
        {
            ["Sar:Telemetry:Database:ConnectionString"] = connectionString,
            ["Sar:Telemetry:Database:MigrateOnStartup"] = "true",
            ["Sar:Messaging:Url"] = natsUrl,
            ["Sar:Authorization:Development:Enabled"] = "true",
            ["Sar:Authorization:Development:Principals:simulator:0"] = "exercise-controller",
            [$"Sar:Authorization:Development:Principals:{TestEvents.OwnerId}:0"] = "trained",
            [$"Sar:Authorization:Development:Principals:{TestEvents.StrangerId}:0"] = "trained",
            ["Sar:Authorization:Development:Principals:viewer:0"] = "c2-operator",
        };
        foreach (var (key, value) in extra ?? [])
        {
            settings[key] = value;
        }

        return new TelemetryFactory(settings, time);
    }

    public static async Task<TelemetryFactory> CreateAsync(InfrastructureFixture infra, string? natsUrl = null, Dictionary<string, string?>? extra = null, TimeProvider? time = null)
    {
        ArgumentNullException.ThrowIfNull(infra);
        return Create(await infra.CreateDatabaseAsync(), natsUrl ?? infra.NatsUrl, extra, time);
    }

    public string ConnectionString => _settings["Sar:Telemetry:Database:ConnectionString"]!;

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
        if (_time is not null)
        {
            builder.ConfigureServices(services => services.Replace(ServiceDescriptor.Singleton(_time)));
        }
    }
}
