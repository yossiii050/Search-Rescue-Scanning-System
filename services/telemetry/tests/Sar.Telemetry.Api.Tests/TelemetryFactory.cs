using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Sar.Testing;

namespace Sar.Telemetry.Api.Tests;

[CollectionDefinition("infrastructure")]
public sealed class InfrastructureTestGroup : ICollectionFixture<InfrastructureFixture>;

/// <summary>The service started in memory against a database and the NATS server of the fixture.</summary>
public sealed class TelemetryFactory : WebApplicationFactory<Program>
{
    private readonly Dictionary<string, string?> _settings;

    private TelemetryFactory(Dictionary<string, string?> settings) => _settings = settings;

    public static TelemetryFactory Create(string connectionString, string natsUrl, Dictionary<string, string?>? extra = null)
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

        return new TelemetryFactory(settings);
    }

    public static async Task<TelemetryFactory> CreateAsync(InfrastructureFixture infra, string? natsUrl = null)
    {
        ArgumentNullException.ThrowIfNull(infra);
        return Create(await infra.CreateDatabaseAsync(), natsUrl ?? infra.NatsUrl);
    }

    public string ConnectionString => _settings["Sar:Telemetry:Database:ConnectionString"]!;

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(_settings));
    }
}
