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
        app.UseServiceDefaults();
        app.UseCors(EdgeGatewayCorsExtensions.PolicyName);
        app.UseWebSocketOriginCheck();
        app.UseRateLimiter();
        app.UsePhotoUploadLimit();
        app.MapReverseProxy();
        return app;
    }
}
