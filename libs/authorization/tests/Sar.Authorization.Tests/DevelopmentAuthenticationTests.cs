using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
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

    [Fact]
    public async Task Handler_does_not_authenticate_when_it_is_not_enabled_even_if_the_scheme_is_registered()
    {
        // Defense in depth: the scheme is registered from configuration at build time; the handler re-checks at request time.
        await using var app = TestApp.Create("Production", configuration: TestApp.Config(developmentEnabled: false));
        await app.StartAsync();
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, "/c2");
            request.Headers.Add(DevelopmentAuthenticationHandler.Header, "ic");
            using var response = await app.GetTestServer().CreateClient().SendAsync(request);

            Assert.Equal(System.Net.HttpStatusCode.Unauthorized, response.StatusCode);
        }
        finally
        {
            await app.StopAsync();
        }
    }

    [Theory]
    [InlineData("/hubs/probe?access_token=dev:ic", System.Net.HttpStatusCode.OK)] // a browser WebSocket cannot set headers: the SignalR client sends the token in the query string
    [InlineData("/hubs/probe?access_token=dev:casual", System.Net.HttpStatusCode.Forbidden)] // authenticated, but the bundle has no c2.view
    [InlineData("/hubs/probe?access_token=dev:nobody", System.Net.HttpStatusCode.Unauthorized)]
    [InlineData("/hubs/probe?access_token=ic", System.Net.HttpStatusCode.Unauthorized)] // only the dev: form is accepted
    [InlineData("/c2?access_token=dev:ic", System.Net.HttpStatusCode.Unauthorized)] // the query token is accepted on hub paths only
    public async Task The_query_token_authenticates_hub_paths_only(string url, System.Net.HttpStatusCode expected)
    {
        await using var app = TestApp.Create("Development");
        await app.StartAsync();

        using var response = await app.GetTestServer().CreateClient().GetAsync(new Uri(url, UriKind.Relative));

        Assert.Equal(expected, response.StatusCode);
    }
}
