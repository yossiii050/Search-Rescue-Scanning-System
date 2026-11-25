using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace Sar.Hosting.Tests;

/// <summary>Builds a minimal in-memory service with the hosting defaults.</summary>
internal static class TestApp
{
    public static WebApplication Create(
        Action<WebApplicationBuilder>? configureBuilder = null,
        Action<WebApplication>? configureApp = null,
        IDictionary<string, string?>? configuration = null)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(configuration ?? new Dictionary<string, string?>());
        builder.AddServiceDefaults("test-service");
        configureBuilder?.Invoke(builder);

        var app = builder.Build();
        app.UseServiceDefaults();
        configureApp?.Invoke(app);
        return app;
    }

    public static HealthCheckRegistration Failing(string name, params string[] tags) =>
        new(name, _ => new FailingCheck(), HealthStatus.Unhealthy, tags);

    private sealed class FailingCheck : IHealthCheck
    {
        public Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken = default) =>
            Task.FromResult(HealthCheckResult.Unhealthy("down"));
    }
}
