using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace Sar.Hosting;

/// <summary>Live and ready health endpoints (ADR-0012 consequences: Kubernetes-ready).</summary>
public static class HealthEndpointExtensions
{
    /// <summary>Health check tag of checks that decide readiness. Untagged checks do not.</summary>
    public const string ReadyTag = "ready";

    public const string LivePath = "/health/live";
    public const string ReadyPath = "/health/ready";

    /// <summary>
    /// <c>/health/live</c> only says the process answers. <c>/health/ready</c> runs the checks tagged
    /// <see cref="ReadyTag"/>, for example the database. A service that must keep serving without the bus
    /// (<c>telemetry</c>, NFR-803) does not tag its bus check.
    /// </summary>
    public static IEndpointRouteBuilder MapServiceHealth(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapHealthChecks(LivePath, new HealthCheckOptions { Predicate = _ => false }).AllowAnonymous();
        endpoints.MapHealthChecks(ReadyPath, new HealthCheckOptions { Predicate = check => check.Tags.Contains(ReadyTag) }).AllowAnonymous();
        return endpoints;
    }
}
