using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;

namespace Sar.Hosting;

/// <summary>
/// Hosting defaults shared by every .NET service (docs/conventions/dotnet.md): OpenTelemetry, health
/// endpoints, Problem Details, and a <see cref="TimeProvider"/>. Add configuration validation with
/// <see cref="ValidatedOptionsExtensions.AddValidatedOptions{TOptions}"/>.
/// </summary>
public static class ServiceDefaultsExtensions
{
    /// <summary>Registers the defaults. Call once, first in <c>Program.cs</c>.</summary>
    public static WebApplicationBuilder AddServiceDefaults(this WebApplicationBuilder builder, string serviceName)
    {
        ArgumentNullException.ThrowIfNull(builder);
        ArgumentException.ThrowIfNullOrWhiteSpace(serviceName);

        builder.AddSarObservability(serviceName);
        builder.Services.AddSarProblemDetails();
        builder.Services.AddHealthChecks();
        builder.Services.AddSingleton(TimeProvider.System);
        return builder;
    }

    /// <summary>Adds the Problem Details middleware and maps the health endpoints.</summary>
    public static WebApplication UseServiceDefaults(this WebApplication app)
    {
        ArgumentNullException.ThrowIfNull(app);

        app.UseSarProblemDetails();
        app.MapServiceHealth();
        return app;
    }
}
