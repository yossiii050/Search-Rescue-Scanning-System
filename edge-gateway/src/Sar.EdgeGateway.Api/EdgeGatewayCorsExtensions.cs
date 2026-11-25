using Microsoft.AspNetCore.Cors.Infrastructure;
using Microsoft.Extensions.Options;

namespace Sar.EdgeGateway.Api;

/// <summary>
/// Configures CORS for the explicitly configured C2 origins (ADR-0004 rule 8, ADR-0012 section 6)
/// and rejects cross-origin WebSocket upgrades whose <c>Origin</c> header is not allow-listed.
/// </summary>
internal static class EdgeGatewayCorsExtensions
{
    public const string PolicyName = "C2ConfiguredOrigins";

    public static IServiceCollection AddEdgeGatewayCors(this IServiceCollection services)
    {
        services.AddCors();
        services.AddSingleton<IConfigureOptions<CorsOptions>, ConfigureEdgeGatewayCorsOptions>();
        return services;
    }

    public static IApplicationBuilder UseWebSocketOriginCheck(this IApplicationBuilder app)
    {
        return app.Use(async (context, next) =>
        {
            if (IsWebSocketUpgradeRequest(context.Request)
                && context.Request.Headers.TryGetValue("Origin", out var originValues))
            {
                var options = context.RequestServices.GetRequiredService<IOptions<EdgeGatewayOptions>>().Value;
                var origin = originValues.ToString();
                if (!options.AllowedOrigins.Contains(origin, StringComparer.OrdinalIgnoreCase))
                {
                    context.Response.StatusCode = StatusCodes.Status403Forbidden;
                    return;
                }
            }

            await next();
        });
    }

    private static bool IsWebSocketUpgradeRequest(HttpRequest request) =>
        request.Headers.Upgrade.Any(header =>
            header is not null
            && header.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
                .Any(token => string.Equals(token, "websocket", StringComparison.OrdinalIgnoreCase)));

    private sealed class ConfigureEdgeGatewayCorsOptions(IOptions<EdgeGatewayOptions> gatewayOptions)
        : IConfigureOptions<CorsOptions>
    {
        public void Configure(CorsOptions options)
        {
            var origins = gatewayOptions.Value.AllowedOrigins;
            options.AddPolicy(PolicyName, policy =>
                policy.WithOrigins(origins)
                    .AllowAnyHeader()
                    .AllowAnyMethod()
                    .AllowCredentials());
        }
    }
}
