using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;

namespace Sar.Hello.Api.Tests;

public sealed class HelloApiTests
{
    private static WebApplicationFactory<Program> Factory(string? greeting) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Test");
            if (greeting is not null)
            {
                builder.ConfigureAppConfiguration((_, config) =>
                    config.AddInMemoryCollection(new Dictionary<string, string?> { ["Sar:Hello:Greeting"] = greeting }));
            }
        });

    [Fact]
    public async Task Hello_returns_the_configured_greeting()
    {
        await using var factory = Factory("hi");
        using var client = factory.CreateClient();

        var body = await client.GetFromJsonAsync<JsonElement>(new Uri("/v1/hello", UriKind.Relative));

        Assert.Equal("hi", body.GetProperty("message").GetString());
    }

    [Fact]
    public async Task Health_endpoints_answer()
    {
        await using var factory = Factory("hi");
        using var client = factory.CreateClient();

        using var live = await client.GetAsync(new Uri("/health/live", UriKind.Relative));
        using var ready = await client.GetAsync(new Uri("/health/ready", UriKind.Relative));

        Assert.Equal(HttpStatusCode.OK, live.StatusCode);
        Assert.Equal(HttpStatusCode.OK, ready.StatusCode);
    }

    [Fact]
    public void Missing_required_configuration_fails_startup_with_the_key_in_the_message()
    {
        // S2-03 AC 3: no Sar:Hello:Greeting in the Test environment.
        using var factory = Factory(greeting: null);

        var error = Assert.Throws<OptionsValidationException>(() => factory.CreateClient());

        Assert.Contains("Sar:Hello:Greeting", string.Join(' ', error.Failures), StringComparison.Ordinal);
    }
}
