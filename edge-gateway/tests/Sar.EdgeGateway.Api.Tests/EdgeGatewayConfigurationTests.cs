using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Yarp.ReverseProxy.Configuration;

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

    [Fact]
    public void Coverage_upstream_defaults_to_the_compose_service_address_when_not_configured()
    {
        using var factory = CreateFactory(ValidSettings());

        var options = factory.Services.GetRequiredService<IOptions<EdgeGatewayOptions>>().Value;
        var cluster = factory.Services.GetRequiredService<IProxyConfigProvider>().GetConfig().Clusters
            .Single(c => c.ClusterId == "coverage");

        Assert.Equal("http://coverage:8080", EdgeGatewayOptions.DefaultCoverageBaseUrl);
        Assert.Equal(EdgeGatewayOptions.DefaultCoverageBaseUrl, options.CoverageBaseUrl);
        Assert.Equal(EdgeGatewayOptions.DefaultCoverageBaseUrl, cluster.Destinations!.Single().Value.Address);
    }

    [Fact]
    public void Configured_coverage_upstream_is_used_for_the_coverage_cluster()
    {
        var settings = ValidSettings();
        settings["Sar:EdgeGateway:CoverageBaseUrl"] = "http://localhost:5105";
        using var factory = CreateFactory(settings);

        var cluster = factory.Services.GetRequiredService<IProxyConfigProvider>().GetConfig().Clusters
            .Single(c => c.ClusterId == "coverage");

        Assert.Equal("http://localhost:5105", cluster.Destinations!.Single().Value.Address);
    }

    [Theory]
    [InlineData("")]
    [InlineData("not-a-url")]
    [InlineData("ftp://coverage:8080")]
    public void Invalid_coverage_upstream_url_fails_startup_with_key_in_message(string value)
    {
        var settings = ValidSettings();
        settings["Sar:EdgeGateway:CoverageBaseUrl"] = value;
        using var factory = CreateFactory(settings);

        var error = Assert.Throws<OptionsValidationException>(() => factory.CreateClient());

        Assert.Contains("Sar:EdgeGateway:CoverageBaseUrl", string.Join(' ', error.Failures), StringComparison.Ordinal);
    }

    private static Dictionary<string, string?> ValidSettings() => new()
    {
        ["Sar:EdgeGateway:TelemetryBaseUrl"] = "http://localhost:5101",
        ["Sar:EdgeGateway:OperationsBaseUrl"] = "http://localhost:5102",
        ["Sar:EdgeGateway:RealtimeGatewayBaseUrl"] = "http://localhost:5103",
        ["Sar:EdgeGateway:SimulatorBaseUrl"] = "http://localhost:5104",
        ["Sar:EdgeGateway:AllowedOrigins:0"] = "http://localhost:5173",
    };
}
