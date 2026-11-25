using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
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
        };
        foreach (var (key, value) in extra ?? [])
        {
            settings[key] = value;
        }

        return new OperationsFactory(settings);
    }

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

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(_settings));
    }
}
