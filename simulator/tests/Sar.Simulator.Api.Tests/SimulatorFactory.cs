using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Sar.Contracts;

namespace Sar.Simulator.Api.Tests;

/// <summary>The simulator service started in memory; its calls of <c>operations</c> and <c>telemetry</c> go to a <see cref="FakeBackend"/>.</summary>
public sealed class SimulatorFactory : WebApplicationFactory<Program>
{
    public FakeBackend Backend { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Sar:Simulator:OperationsBaseUrl"] = "http://operations.test",
            ["Sar:Simulator:TelemetryBaseUrl"] = "http://telemetry.test",
            ["Sar:Simulator:MaxSearchersPerRun"] = "60",
            ["Sar:Simulator:CollectionStartGraceSec"] = "1",
            ["Sar:Authorization:Development:Enabled"] = "true",
            ["Sar:Authorization:Development:Principals:controller:0"] = "exercise-controller",
            ["Sar:Authorization:Development:Principals:viewer:0"] = "c2-operator",
        }));
        builder.ConfigureServices(services =>
        {
            services.AddHttpClient<OperationsClient>().ConfigurePrimaryHttpMessageHandler(() => Backend);
            services.AddHttpClient<TelemetryClient>().ConfigurePrimaryHttpMessageHandler(() => Backend);
        });
    }

    public HttpClient Controller(string principal = "controller")
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Principal", principal);
        return client;
    }
}
