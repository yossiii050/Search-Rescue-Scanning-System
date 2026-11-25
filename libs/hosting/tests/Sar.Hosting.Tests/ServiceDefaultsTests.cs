using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using OpenTelemetry.Trace;

namespace Sar.Hosting.Tests;

public sealed class ServiceDefaultsTests
{
    private static async Task<(HttpStatusCode Status, string? ContentType, JsonElement Body)> GetAsync(WebApplication app, string path)
    {
        await app.StartAsync();
        try
        {
            using var response = await app.GetTestServer().CreateClient().GetAsync(path);
            var text = await response.Content.ReadAsStringAsync();
            var isJson = response.Content.Headers.ContentType?.MediaType?.EndsWith("json", StringComparison.Ordinal) == true;
            var body = isJson ? JsonDocument.Parse(text).RootElement.Clone() : default;
            return (response.StatusCode, response.Content.Headers.ContentType?.MediaType, body);
        }
        finally
        {
            await app.StopAsync();
        }
    }

    [Fact]
    public async Task Unhandled_exception_becomes_problem_details_with_reason_code_and_no_detail()
    {
        await using var app = TestApp.Create(configureApp: a =>
            a.MapGet("/boom", () => { throw new InvalidOperationException("secret internal detail"); }));

        var (status, contentType, body) = await GetAsync(app, "/boom");

        Assert.Equal(HttpStatusCode.InternalServerError, status);
        Assert.Equal("application/problem+json", contentType);
        Assert.Equal(500, body.GetProperty("status").GetInt32());
        Assert.Equal(ReasonCodes.InternalUnexpected, body.GetProperty("reasonCode").GetString());
        Assert.DoesNotContain("secret internal detail", body.GetRawText(), StringComparison.Ordinal);
        Assert.False(body.TryGetProperty("title", out _));
        Assert.False(body.TryGetProperty("detail", out _));
    }

    [Fact]
    public async Task Unknown_route_is_a_problem_with_a_status_reason_code()
    {
        await using var app = TestApp.Create();

        var (status, contentType, body) = await GetAsync(app, "/nope");

        Assert.Equal(HttpStatusCode.NotFound, status);
        Assert.Equal("application/problem+json", contentType);
        Assert.Equal("http.status-404", body.GetProperty("reasonCode").GetString());
    }

    [Fact]
    public async Task Live_endpoint_answers_even_when_a_ready_check_fails()
    {
        await using var app = TestApp.Create(b =>
            b.Services.AddHealthChecks().Add(TestApp.Failing("db", HealthEndpointExtensions.ReadyTag)));

        var (status, _, _) = await GetAsync(app, HealthEndpointExtensions.LivePath);

        Assert.Equal(HttpStatusCode.OK, status);
    }

    [Fact]
    public async Task Ready_endpoint_is_503_when_a_ready_tagged_check_fails()
    {
        await using var app = TestApp.Create(b =>
            b.Services.AddHealthChecks().Add(TestApp.Failing("db", HealthEndpointExtensions.ReadyTag)));

        var (status, _, _) = await GetAsync(app, HealthEndpointExtensions.ReadyPath);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, status);
    }

    [Fact]
    public async Task Ready_endpoint_ignores_checks_that_are_not_tagged_ready()
    {
        // NFR-803: a service that keeps working without the bus does not tag its bus check.
        await using var app = TestApp.Create(b =>
            b.Services.AddHealthChecks().Add(TestApp.Failing("bus")));

        var (status, _, _) = await GetAsync(app, HealthEndpointExtensions.ReadyPath);

        Assert.Equal(HttpStatusCode.OK, status);
    }

    [Fact]
    public async Task Defaults_register_tracing_and_a_time_provider()
    {
        await using var app = TestApp.Create();

        Assert.NotNull(app.Services.GetService<TracerProvider>());
        Assert.Same(TimeProvider.System, app.Services.GetRequiredService<TimeProvider>());
        await Task.CompletedTask;
    }
}
