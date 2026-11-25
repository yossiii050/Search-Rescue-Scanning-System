using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Options;

namespace Sar.Authorization.Tests;

/// <summary>S2-07 AC 3: the development handler never runs outside the Development environment (D5, architecture section 10).</summary>
public sealed class DevelopmentAuthenticationTests
{
    [Theory]
    [InlineData("Production")]
    [InlineData("Staging")]
    [InlineData("Test")]
    public async Task Service_refuses_to_start_when_the_development_handler_is_enabled_outside_development(string environment)
    {
        await using var app = TestApp.Create(environment, configuration: TestApp.Config(developmentEnabled: true));

        var error = await Assert.ThrowsAsync<OptionsValidationException>(() => app.StartAsync());

        Assert.Contains("Sar:Authorization:Development:Enabled", string.Join(' ', error.Failures), StringComparison.Ordinal);
        Assert.Contains(environment, string.Join(' ', error.Failures), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Service_starts_in_development_with_the_handler_enabled()
    {
        await using var app = TestApp.Create("Development");

        await app.StartAsync();
        await app.StopAsync();
    }

    [Theory]
    [InlineData("Production")]
    [InlineData("Development")]
    public async Task Service_starts_when_the_handler_is_not_enabled(string environment)
    {
        await using var app = TestApp.Create(environment, configuration: TestApp.Config(developmentEnabled: false));

        await app.StartAsync();
        await app.StopAsync();
    }

    [Fact]
    public async Task Default_configuration_leaves_the_development_handler_off()
    {
        await using var app = TestApp.Create("Production", configuration: new Dictionary<string, string?>());

        await app.StartAsync();
        await app.StopAsync();
    }
}
