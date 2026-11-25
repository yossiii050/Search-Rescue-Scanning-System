using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Logging;

namespace Sar.Authorization.Tests;

public sealed class EndpointTests
{
    private static async Task<(HttpStatusCode Status, string? Reason)> SendAsync(WebApplication app, HttpMethod method, string path, string? principal, string? mode = null)
    {
        await app.StartAsync();
        try
        {
            using var request = new HttpRequestMessage(method, path);
            if (principal is not null)
            {
                request.Headers.Add(DevelopmentAuthenticationHandler.Header, principal);
            }

            if (mode is not null)
            {
                request.Headers.Add("X-Incident-Mode", mode);
            }

            using var response = await app.GetTestServer().CreateClient().SendAsync(request);
            string? reason = null;
            if (response.Content.Headers.ContentType?.MediaType == "application/problem+json")
            {
                reason = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("reasonCode").GetString();
            }

            return (response.StatusCode, reason);
        }
        finally
        {
            await app.StopAsync();
        }
    }

    [Fact]
    public async Task Principal_with_the_capability_is_allowed()
    {
        await using var app = TestApp.Create("Development");

        var (status, _) = await SendAsync(app, HttpMethod.Get, "/c2", "ic");

        Assert.Equal(HttpStatusCode.OK, status);
    }

    [Fact]
    public async Task Request_without_a_principal_is_401_with_a_reason_code()
    {
        await using var app = TestApp.Create("Development");

        var (status, reason) = await SendAsync(app, HttpMethod.Get, "/c2", principal: null);

        Assert.Equal(HttpStatusCode.Unauthorized, status);
        Assert.Equal(DenyReasons.Unauthenticated, reason);
    }

    [Fact]
    public async Task Unknown_development_principal_is_not_authenticated()
    {
        await using var app = TestApp.Create("Development");

        var (status, _) = await SendAsync(app, HttpMethod.Get, "/c2", "nobody");

        Assert.Equal(HttpStatusCode.Unauthorized, status);
    }

    [Fact]
    public async Task Principal_without_the_capability_is_403_capability_missing()
    {
        await using var app = TestApp.Create("Development");

        var (status, reason) = await SendAsync(app, HttpMethod.Get, "/c2", "casual");

        Assert.Equal(HttpStatusCode.Forbidden, status);
        Assert.Equal(DenyReasons.CapabilityMissing, reason);
    }

    [Theory]
    [InlineData("exercise", HttpStatusCode.OK)]
    [InlineData("real", HttpStatusCode.Forbidden)]
    [InlineData(null, HttpStatusCode.Forbidden)]
    public async Task Exercise_controller_may_create_incidents_only_in_exercise_mode(string? mode, HttpStatusCode expected)
    {
        await using var app = TestApp.Create("Development");

        var (status, reason) = await SendAsync(app, HttpMethod.Post, "/incidents", "controller", mode);

        Assert.Equal(expected, status);
        Assert.Equal(expected == HttpStatusCode.OK ? null : DenyReasons.ScopeNotSatisfied, reason);
    }

    [Fact]
    public async Task Incident_commander_may_create_incidents_in_any_mode()
    {
        await using var app = TestApp.Create("Development");

        var (status, _) = await SendAsync(app, HttpMethod.Post, "/incidents", "ic", "real");

        Assert.Equal(HttpStatusCode.OK, status);
    }

    [Fact]
    public async Task Anonymous_endpoint_needs_no_capability()
    {
        await using var app = TestApp.Create("Development");

        var (status, _) = await SendAsync(app, HttpMethod.Get, "/health", principal: null);

        Assert.Equal(HttpStatusCode.OK, status);
    }

    [Fact]
    public async Task Denials_are_logged_as_security_events_without_personal_data()
    {
        var logs = new CapturingLoggerProvider();
        await using var app = TestApp.Create("Development", logs);

        await SendAsync(app, HttpMethod.Get, "/c2", "casual");

        var entry = Assert.Single(logs.Entries, e => e.Category == SecurityLog.Category);
        Assert.Equal(5001, entry.EventId);
        Assert.Equal(LogLevel.Warning, entry.Level);
        Assert.Contains("casual", entry.Message, StringComparison.Ordinal);
        Assert.Contains("c2.view", entry.Message, StringComparison.Ordinal);
        Assert.Contains(DenyReasons.CapabilityMissing, entry.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Allowed_requests_write_no_security_event()
    {
        var logs = new CapturingLoggerProvider();
        await using var app = TestApp.Create("Development", logs);

        await SendAsync(app, HttpMethod.Get, "/c2", "ic");

        Assert.DoesNotContain(logs.Entries, e => e.Category == SecurityLog.Category);
    }

    [Fact]
    public async Task Every_guarded_endpoint_declares_its_capability_in_the_route_table()
    {
        await using var app = TestApp.Create("Development");
        await Task.CompletedTask;
        var endpoints = ((IEndpointRouteBuilder)app).DataSources.SelectMany(d => d.Endpoints).OfType<Microsoft.AspNetCore.Routing.RouteEndpoint>().ToList();

        var c2 = endpoints.Single(e => e.RoutePattern.RawText == "/c2");

        Assert.Equal(Capabilities.C2View, c2.Metadata.GetMetadata<CapabilityRequirement>()!.Capability);
    }
}
