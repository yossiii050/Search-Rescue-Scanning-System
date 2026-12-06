using Microsoft.Extensions.Options;
using Sar.Hosting;
using Yarp.ReverseProxy.Configuration;

namespace Sar.EdgeGateway.Api;

/// <summary>
/// Registers and maps the edge gateway pipeline so <c>Program.cs</c> and Kestrel integration
/// tests share the exact same setup.
/// </summary>
internal static class EdgeGatewayApplicationExtensions
{
    public static WebApplicationBuilder AddEdgeGateway(this WebApplicationBuilder builder)
    {
        builder.AddServiceDefaults("edge-gateway");
        builder.Services.AddValidatedOptions<EdgeGatewayOptions>(EdgeGatewayOptions.Section);
        builder.Services.AddEdgeGatewayCors();
        builder.Services.AddEdgeGatewayRateLimit();
        builder.Services.AddSingleton<IProxyConfigProvider, EdgeGatewayProxyConfigProvider>();
        builder.Services.AddReverseProxy();
        return builder;
    }

    public static WebApplication UseEdgeGateway(this WebApplication app)
    {
        app.UseTrustedForwardedHeaders();
        app.UseServiceDefaults();
        app.UseCors(EdgeGatewayCorsExtensions.PolicyName);
        app.UseWebSocketOriginCheck();
        app.UseRateLimiter();
        app.UsePhotoUploadLimit();
        app.MapReverseProxy();
        return app;
    }

    /// <summary>
    /// Applies the first <c>X-Forwarded-Proto</c> (http or https) and <c>X-Forwarded-Host</c> value to the request when
    /// <see cref="EdgeGatewayOptions.TrustForwardedHeaders"/> is set; YARP then forwards them to Keycloak (issuer = public origin).
    /// </summary>
    private static IApplicationBuilder UseTrustedForwardedHeaders(this IApplicationBuilder app)
    {
        return app.Use(async (context, next) =>
        {
            if (context.RequestServices.GetRequiredService<IOptions<EdgeGatewayOptions>>().Value.TrustForwardedHeaders)
            {
                var proto = FirstValue(context.Request.Headers["X-Forwarded-Proto"].ToString());
                if (string.Equals(proto, "https", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(proto, "http", StringComparison.OrdinalIgnoreCase))
                {
                    context.Request.Scheme = proto.ToLowerInvariant();
                }

                var host = FirstValue(context.Request.Headers["X-Forwarded-Host"].ToString());
                if (host.Length > 0 && Uri.TryCreate("http://" + host, UriKind.Absolute, out var hostUri) && hostUri.Authority.Length > 0 && hostUri.AbsolutePath == "/")
                {
                    context.Request.Host = new HostString(host);
                }
            }

            await next();
        });
    }

    private static string FirstValue(string header) =>
        header.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).FirstOrDefault() ?? string.Empty;
}
