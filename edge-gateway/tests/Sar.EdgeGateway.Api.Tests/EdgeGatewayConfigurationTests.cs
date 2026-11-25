using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;

namespace Sar.EdgeGateway.Api.Tests;

public sealed class EdgeGatewayConfigurationTests
{
    private static WebApplicationFactory<Program> CreateFactory(Dictionary<string, string?> configValues) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Test");
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(configValues));
        });

    [Fact]
    public void Missing_required_upstream_url_fails_startup_with_key_in_message()
    {
        using var factory = CreateFactory(new Dictionary<string, string?>
        {
            ["Sar:EdgeGateway:OperationsBaseUrl"] = "http://localhost:5102",
            ["Sar:EdgeGateway:RealtimeGatewayBaseUrl"] = "http://localhost:5103",
            ["Sar:EdgeGateway:SimulatorBaseUrl"] = "http://localhost:5104",
            ["Sar:EdgeGateway:AllowedOrigins:0"] = "http://localhost:5173",
        });

        var error = Assert.Throws<OptionsValidationException>(() => factory.CreateClient());

        Assert.Contains("Sar:EdgeGateway:TelemetryBaseUrl", string.Join(' ', error.Failures), StringComparison.Ordinal);
    }

    [Fact]
    public void Wildcard_cors_origin_fails_startup_with_key_in_message()
    {
        using var factory = CreateFactory(new Dictionary<string, string?>
        {
            ["Sar:EdgeGateway:TelemetryBaseUrl"] = "http://localhost:5101",
            ["Sar:EdgeGateway:OperationsBaseUrl"] = "http://localhost:5102",
            ["Sar:EdgeGateway:RealtimeGatewayBaseUrl"] = "http://localhost:5103",
            ["Sar:EdgeGateway:SimulatorBaseUrl"] = "http://localhost:5104",
            ["Sar:EdgeGateway:AllowedOrigins:0"] = "*",
        });

        var error = Assert.Throws<OptionsValidationException>(() => factory.CreateClient());

        Assert.Contains("Sar:EdgeGateway:AllowedOrigins", string.Join(' ', error.Failures), StringComparison.Ordinal);
    }
}
