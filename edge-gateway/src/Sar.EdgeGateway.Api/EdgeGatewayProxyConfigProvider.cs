using Microsoft.Extensions.Options;
using Microsoft.Extensions.Primitives;
using Yarp.ReverseProxy.Configuration;

namespace Sar.EdgeGateway.Api;

/// <summary>
/// Builds the YARP routes and clusters from validated <see cref="EdgeGatewayOptions"/>.
/// The coverage snapshot, raw tracks, and a searcher's own coverage go to <c>coverage</c> (ICD-002 sections 4, 4.2, and 4.3). The identity API goes to
/// <c>identity</c> and Keycloak is proxied under <c>/auth</c> (S4-11); login endpoints are rate limited. Sprint 7 (S7-09) adds the alert
/// routes of <c>operations</c> and the field hub <c>/hubs/field</c> of <c>realtime-gateway</c>; priority events and the downlink are covered by the
/// <c>/v1/telemetry</c> route. Authentication passes through unchanged: the gateway adds no authentication of its own.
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
                RouteId = "field-own-coverage",
                ClusterId = "coverage",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/field/participations/{participationId}/coverage" },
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
                RouteId = "operations-field-api",
                ClusterId = "operations",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/field/{**catch-all}" },
            },
            new()
            {
                RouteId = "operations-catalogs-api",
                ClusterId = "operations",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/catalogs" },
            },
            new()
            {
                RouteId = "operations-reference-points-api",
                ClusterId = "operations",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/reference-points/{**catch-all}" },
            },
            new()
            {
                RouteId = "subject-vault-sensitive",
                ClusterId = "subject-vault",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/subjects/{subjectId}/sensitive" },
            },
            new()
            {
                RouteId = "subject-vault-sensitive-access",
                ClusterId = "subject-vault",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/subjects/{subjectId}/sensitive-access" },
            },
            new()
            {
                RouteId = "operations-subjects-api",
                ClusterId = "operations",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/subjects/{**catch-all}" },
            },
            new()
            {
                RouteId = "operations-teams-api",
                ClusterId = "operations",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/teams/{**catch-all}" },
            },
            new()
            {
                RouteId = "operations-team-invitations-api",
                ClusterId = "operations",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/team-invitations/{**catch-all}" },
            },
            new()
            {
                RouteId = "operations-tasks-api",
                ClusterId = "operations",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/tasks/{**catch-all}" },
            },
            new()
            {
                RouteId = "operations-assignments-api",
                ClusterId = "operations",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/assignments/{**catch-all}" },
            },
            new()
            {
                RouteId = "operations-alerts-api",
                ClusterId = "operations",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/alerts/{**catch-all}" },
            },
            new()
            {
                RouteId = "operations-c2-alerts-api",
                ClusterId = "operations",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/c2/alerts/{**catch-all}" },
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
            new()
            {
                RouteId = "field-hub",
                ClusterId = "realtime-gateway",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/hubs/field/{**catch-all}" },
            },

            new()
            {
                RouteId = "identity-me",
                ClusterId = "identity",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/me" },
            },
            new()
            {
                RouteId = "identity-users",
                ClusterId = "identity",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/users/{**catch-all}" },
            },
            new()
            {
                RouteId = "identity-qualifications",
                ClusterId = "identity",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/qualifications/{**catch-all}" },
            },
            new()
            {
                RouteId = "identity-audit",
                ClusterId = "identity",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/audit/{**catch-all}" },
            },
            new()
            {
                RouteId = "identity-security-events",
                ClusterId = "identity",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Match = new RouteMatch { Path = "/v1/security-events" },
            },
            new()
            {
                RouteId = "keycloak-login-form",
                ClusterId = "keycloak",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                RateLimiterPolicy = EdgeGatewayRateLimitExtensions.LoginPolicy,
                Order = 0,
                Match = new RouteMatch { Path = "/auth/realms/{realm}/login-actions/authenticate" },
            },
            new()
            {
                RouteId = "keycloak-token",
                ClusterId = "keycloak",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                RateLimiterPolicy = EdgeGatewayRateLimitExtensions.LoginPolicy,
                Order = 0,
                Match = new RouteMatch { Path = "/auth/realms/{realm}/protocol/openid-connect/token" },
            },
            new()
            {
                RouteId = "keycloak",
                ClusterId = "keycloak",
                CorsPolicy = EdgeGatewayCorsExtensions.PolicyName,
                Order = 10,
                Match = new RouteMatch { Path = "/auth/{**catch-all}" },
            },
        };

        var clusters = new List<ClusterConfig>
        {
            BuildCluster("telemetry", value.TelemetryBaseUrl),
            BuildCluster("operations", value.OperationsBaseUrl),
            BuildCluster("realtime-gateway", value.RealtimeGatewayBaseUrl),
            BuildCluster("simulator", value.SimulatorBaseUrl),
            BuildCluster("coverage", value.CoverageBaseUrl),
            BuildCluster("identity", value.IdentityBaseUrl),
            BuildCluster("keycloak", value.KeycloakBaseUrl),
            BuildCluster("subject-vault", value.SubjectVaultBaseUrl),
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
