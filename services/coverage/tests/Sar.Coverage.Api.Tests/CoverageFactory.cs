using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Sar.Testing;

namespace Sar.Coverage.Api.Tests;

[CollectionDefinition("infrastructure")]
public sealed class InfrastructureTestGroup : ICollectionFixture<InfrastructureFixture>;

/// <summary>The service started in memory against a database and the NATS server of the fixture.</summary>
public sealed class CoverageFactory : WebApplicationFactory<Program>
{
    private readonly Dictionary<string, string?> _settings;

    private CoverageFactory(Dictionary<string, string?> settings) => _settings = settings;

    public static CoverageFactory Create(string connectionString, string natsUrl, Dictionary<string, string?>? extra = null)
    {
        var settings = new Dictionary<string, string?>
        {
            ["Sar:Coverage:Database:ConnectionString"] = connectionString,
            ["Sar:Coverage:Database:MigrateOnStartup"] = "true",
            ["Sar:Coverage:ConsumerRetryDelaySec"] = "0.5",
            ["Sar:Messaging:Url"] = natsUrl,
        };
        foreach (var (key, value) in extra ?? [])
        {
            settings[key] = value;
        }

        return new CoverageFactory(settings);
    }

    public static async Task<CoverageFactory> CreateAsync(InfrastructureFixture infra, string? natsUrl = null, Dictionary<string, string?>? extra = null)
    {
        ArgumentNullException.ThrowIfNull(infra);
        return Create(await infra.CreateDatabaseAsync(), natsUrl ?? infra.NatsUrl, extra);
    }

    public string ConnectionString => _settings["Sar:Coverage:Database:ConnectionString"]!;

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(_settings));
    }
}
