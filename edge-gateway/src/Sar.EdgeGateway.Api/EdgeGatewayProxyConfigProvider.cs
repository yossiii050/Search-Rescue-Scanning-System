using Microsoft.Extensions.Options;
using Microsoft.Extensions.Primitives;
using Yarp.ReverseProxy.Configuration;

namespace Sar.EdgeGateway.Api;

/// <summary>
/// Builds the YARP routes and clusters from validated <see cref="EdgeGatewayOptions"/>.
/// The coverage snapshot and raw tracks go to <c>coverage</c> (ICD-002 sections 4 and 4.2, S3-09).
/// </summary>
internal sealed class EdgeGatewayProxyConfigProvider : IProxyConfigProvider
{
    private readonly InMemoryProxyConfig _config;

    public EdgeGatewayProxyConfigProvider(IOptions<EdgeGatewayOptions> options)
    {
        ArgumentNullException.ThrowIfNull(options);
        var value = options.Value;

        var routes = new List<RouteConfig>
        {
            new()
            {
                RouteId = "c2-telemetry-snapshot",
                ClusterId = "telemetry",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/c2/incidents/{incidentId}/telemetry-snapshot" },
            },
            new()
            {
                RouteId = "c2-operations-snapshot",
                ClusterId = "operations",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/c2/incidents/{incidentId}/operations-snapshot" },
            },
            new()
            {
                RouteId = "c2-coverage-snapshot",
                ClusterId = "coverage",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/c2/incidents/{incidentId}/coverage-snapshot" },
            },
            new()
            {
                RouteId = "c2-coverage-tracks",
                ClusterId = "coverage",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/c2/incidents/{incidentId}/tracks" },
            },
            new()
            {
                RouteId = "telemetry-api",
                ClusterId = "telemetry",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/telemetry/{**catch-all}" },
            },
            new()
            {
                RouteId = "operations-incidents-api",
                ClusterId = "operations",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/incidents/{**catch-all}" },
            },
            new()
            {
                RouteId = "operations-participations-api",
                ClusterId = "operations",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/participations/{**catch-all}" },
            },
            new()
            {
                RouteId = "simulator-api",
                ClusterId = "simulator",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/simulator/{**catch-all}" },
            },
            new()
            {
                RouteId = "c2-hub",
                ClusterId = "realtime-gateway",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/hubs/c2/{**catch-all}" },
            },
        };

        var clusters = new List<ClusterConfig>
        {
            BuildCluster("telemetry", value.TelemetryBaseUrl),
            BuildCluster("operations", value.OperationsBaseUrl),
            BuildCluster("realtime-gateway", value.RealtimeGatewayBaseUrl),
            BuildCluster("simulator", value.SimulatorBaseUrl),
            BuildCluster("coverage", value.CoverageBaseUrl),
        };

        _config = new InMemoryProxyConfig(routes, clusters);
    }

    public IProxyConfig GetConfig() => _config;

    private static ClusterConfig BuildCluster(string clusterId, string address) =>
        new()
        {
            ClusterId = clusterId,
            Destinations = new Dictionary<string, DestinationConfig>(StringComparer.OrdinalIgnoreCase)
            {
                ["primary"] = new() { Address = address },
            },
        };

    private sealed class InMemoryProxyConfig(IReadOnlyList<RouteConfig> routes, IReadOnlyList<ClusterConfig> clusters)
        : IProxyConfig
    {
        public IReadOnlyList<RouteConfig> Routes { get; } = routes;

        public IReadOnlyList<ClusterConfig> Clusters { get; } = clusters;

        public IChangeToken ChangeToken { get; } = new CancellationChangeToken(CancellationToken.None);
    }
}
