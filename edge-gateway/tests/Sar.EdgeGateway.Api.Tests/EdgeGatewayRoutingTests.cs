using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Yarp.ReverseProxy.Configuration;

namespace Sar.EdgeGateway.Api.Tests;

public sealed class EdgeGatewayRoutingTests
{
    private const string IncidentId = "11111111-1111-4111-8111-111111111111";
    private const string ParticipationId = "22222222-2222-4222-8222-222222222222";
    private const string OtherParticipationId = "33333333-3333-4333-8333-333333333333";

    /// <summary>
    /// Regression (S3-09 AC 3): the routes that existed before S3-09 still reach the same upstream
    /// with the same method. Rows must not be removed or changed; new routes get their own tests.
    /// </summary>
    [Theory]
    [InlineData("GET", $"/v1/c2/incidents/{IncidentId}/telemetry-snapshot", "telemetry")]
    [InlineData("GET", $"/v1/c2/incidents/{IncidentId}/operations-snapshot", "operations")]
    [InlineData("POST", "/v1/telemetry/batches", "telemetry")]
    [InlineData("GET", $"/v1/telemetry/downlink?participationId={ParticipationId}", "telemetry")]
    [InlineData("POST", "/v1/incidents", "operations")]
    [InlineData("POST", $"/v1/incidents/{IncidentId}/simulated-participations", "operations")]
    [InlineData("POST", $"/v1/participations/{ParticipationId}/state", "operations")]
    [InlineData("POST", "/v1/simulator/runs", "simulator")]
    [InlineData("POST", "/hubs/c2/negotiate?negotiateVersion=1", "realtime-gateway")]
    [InlineData("GET", $"/v1/c2/incidents/{IncidentId}/coverage-snapshot", "coverage")]
    public async Task All_c2_and_api_endpoints_are_reached_through_one_gateway_origin(
        string method,
        string pathAndQuery,
        string expectedUpstream)
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(new HttpMethod(method), pathAndQuery);

        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(expectedUpstream, body.GetProperty("upstream").GetString());
        Assert.Equal(method, body.GetProperty("method").GetString());
    }

    /// <summary>
    /// Regression (S3-09 AC 3): the effective YARP route table includes the routes of each accepted sprint. Any unexpected added, removed, or re-pointed route fails this test.
    /// </summary>
    [Fact]
    public async Task Route_table_is_the_sprint_2_table_plus_the_coverage_routes()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        var config = harness.GatewayServices.GetRequiredService<IProxyConfigProvider>().GetConfig();

        var actual = config.Routes
            .Select(route => (route.RouteId, route.Match.Path, route.ClusterId, route.Match.Methods))
            .OrderBy(route => route.RouteId, StringComparer.Ordinal)
            .ToArray();

        (string RouteId, string? Path, string? ClusterId, IReadOnlyList<string>? Methods)[] expected =
        [
            ("c2-coverage-snapshot", "/v1/c2/incidents/{incidentId}/coverage-snapshot", "coverage", null),
            ("c2-coverage-tracks", "/v1/c2/incidents/{incidentId}/tracks", "coverage", null),
            ("c2-hub", "/hubs/c2/{**catch-all}", "realtime-gateway", null),
            ("c2-operations-snapshot", "/v1/c2/incidents/{incidentId}/operations-snapshot", "operations", null),
            ("c2-telemetry-snapshot", "/v1/c2/incidents/{incidentId}/telemetry-snapshot", "telemetry", null),
            ("operations-incidents-api", "/v1/incidents/{**catch-all}", "operations", null),
            ("operations-participations-api", "/v1/participations/{**catch-all}", "operations", null),
            ("simulator-api", "/v1/simulator/{**catch-all}", "simulator", null),
            ("telemetry-api", "/v1/telemetry/{**catch-all}", "telemetry", null),
        ];
        // S4-11 adds identity and Keycloak routes (AC 2 of S4-11): every earlier route is unchanged, nothing else is added.
        var identityAndAuthRouteIds = new[]
        {
            "identity-audit", "identity-me", "identity-qualifications", "identity-security-events", "identity-users",
            "keycloak", "keycloak-login-form", "keycloak-token",
        };
        // S5-13 adds the Sprint 5 routes (catalogs, reference points, subjects, the subject vault); every earlier route is unchanged.
        var sprint5RouteIds = new[]
        {
            "operations-catalogs-api", "operations-reference-points-api", "operations-subjects-api", "subject-vault-sensitive", "subject-vault-sensitive-access",
        };
        // S6-08 adds the teams and tasking routes (teams, team invitations, tasks, assignments); every earlier route is unchanged.
        var sprint6RouteIds = new[]
        {
            "operations-assignments-api", "operations-tasks-api", "operations-team-invitations-api", "operations-teams-api",
        };
        // S7-09 adds alert routes and the field hub; every earlier route is unchanged.
        var sprint7RouteIds = new[] { "field-hub", "operations-alerts-api", "operations-c2-alerts-api" };
        // S8-11 adds the field API route; every earlier route is unchanged.
        var sprint8RouteIds = new[] { "operations-field-api" };
        // S15-03 adds the searcher's own coverage; every earlier route is unchanged.
        var sprint15RouteIds = new[] { "field-own-coverage" };
        Assert.Equal(expected, actual.Where(route => !identityAndAuthRouteIds.Contains(route.RouteId) && !sprint5RouteIds.Contains(route.RouteId) && !sprint6RouteIds.Contains(route.RouteId) && !sprint7RouteIds.Contains(route.RouteId) && !sprint8RouteIds.Contains(route.RouteId) && !sprint15RouteIds.Contains(route.RouteId)).ToArray());
        Assert.Equal(
            sprint15RouteIds,
            actual.Select(route => route.RouteId).Where(sprint15RouteIds.Contains).ToArray());
        Assert.Equal(
            sprint7RouteIds.Order(StringComparer.Ordinal).ToArray(),
            actual.Select(route => route.RouteId).Where(sprint7RouteIds.Contains).ToArray());
        Assert.Equal(
            sprint8RouteIds.Order(StringComparer.Ordinal).ToArray(),
            actual.Select(route => route.RouteId).Where(sprint8RouteIds.Contains).ToArray());
        Assert.Equal(
            sprint6RouteIds.Order(StringComparer.Ordinal).ToArray(),
            actual.Select(route => route.RouteId).Where(sprint6RouteIds.Contains).ToArray());
        Assert.Equal(
            sprint5RouteIds.Order(StringComparer.Ordinal).ToArray(),
            actual.Select(route => route.RouteId).Where(sprint5RouteIds.Contains).ToArray());
        Assert.Equal(
            identityAndAuthRouteIds.Order(StringComparer.Ordinal).ToArray(),
            actual.Select(route => route.RouteId).Where(identityAndAuthRouteIds.Contains).ToArray());
        Assert.All(config.Routes, route => Assert.Equal(EdgeGatewayCorsExtensions.PolicyName, route.CorsPolicy));

        Assert.Equal(
            ["coverage", "identity", "keycloak", "operations", "realtime-gateway", "simulator", "subject-vault", "telemetry"],
            config.Clusters.Select(cluster => cluster.ClusterId).Order(StringComparer.Ordinal).ToArray());
    }

    /// <summary>S4-11 AC 1: the identity API (ICD-005) is reached through the single origin, with the bearer token unchanged.</summary>
    [Theory]
    [InlineData("GET", "/v1/me")]
    [InlineData("GET", "/v1/users?query=dana&limit=20")]
    [InlineData("GET", "/v1/users/11111111-1111-4111-8111-111111111111")]
    [InlineData("PUT", "/v1/users/11111111-1111-4111-8111-111111111111/roles")]
    [InlineData("POST", "/v1/users/11111111-1111-4111-8111-111111111111/block")]
    [InlineData("POST", "/v1/users/11111111-1111-4111-8111-111111111111/credential-reset")]
    [InlineData("GET", "/v1/qualifications")]
    [InlineData("POST", "/v1/qualifications")]
    [InlineData("GET", "/v1/audit?actorId=system")]
    [InlineData("GET", "/v1/security-events?kind=login-failed")]
    public async Task Identity_api_is_routed_to_identity_with_the_authorization_header_unchanged(string method, string pathAndQuery)
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(new HttpMethod(method), pathAndQuery);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "header.payload.signature");

        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("identity", body.GetProperty("upstream").GetString());
        Assert.Equal(method, body.GetProperty("method").GetString());
        Assert.Equal("Bearer header.payload.signature", body.GetProperty("authorization").GetString());
        Assert.Equal(pathAndQuery, body.GetProperty("path").GetString() + body.GetProperty("query").GetString());
    }

    /// <summary>S7-09 AC 1: the Sprint 7 routes (alerts, priority events, downlink, field hub) pass the bearer token unchanged to their upstream.</summary>
    [Theory]
    [InlineData("POST", "/v1/alerts/44444444-4444-4444-8444-444444444444/acknowledge", "operations")]
    [InlineData("POST", "/v1/alerts/44444444-4444-4444-8444-444444444444/handle", "operations")]
    [InlineData("POST", "/v1/alerts/44444444-4444-4444-8444-444444444444/resolve-sos", "operations")]
    [InlineData("POST", "/v1/alerts/44444444-4444-4444-8444-444444444444/verification", "operations")]
    [InlineData("POST", "/v1/alerts/44444444-4444-4444-8444-444444444444/report-text", "operations")]
    [InlineData("GET", "/v1/c2/alerts/summary", "operations")]
    [InlineData("POST", $"/v1/incidents/{IncidentId}/broadcasts", "operations")]
    [InlineData("POST", "/v1/telemetry/priority-events", "telemetry")]
    [InlineData("GET", $"/v1/telemetry/downlink?participationId={ParticipationId}&afterSeq=3", "telemetry")]
    [InlineData("POST", "/v1/telemetry/downlink/ack", "telemetry")]
    [InlineData("POST", "/hubs/field/negotiate?negotiateVersion=1", "realtime-gateway")]
    public async Task Sprint_7_routes_reach_their_upstream_with_the_authorization_header_unchanged(string method, string pathAndQuery, string expectedUpstream)
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(new HttpMethod(method), pathAndQuery);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "header.payload.signature");

        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(expectedUpstream, body.GetProperty("upstream").GetString());
        Assert.Equal(method, body.GetProperty("method").GetString());
        Assert.Equal("Bearer header.payload.signature", body.GetProperty("authorization").GetString());
        Assert.Equal(pathAndQuery, body.GetProperty("path").GetString() + body.GetProperty("query").GetString());
    }

    /// <summary>S4-11 AC 1: Keycloak is reached under <c>/auth</c> with the path unchanged (Keycloak runs with that relative path).</summary>
    [Theory]
    [InlineData("GET", "/auth/realms/sar/protocol/openid-connect/auth?client_id=c2-web&response_type=code")]
    [InlineData("GET", "/auth/realms/sar/.well-known/openid-configuration")]
    [InlineData("GET", "/auth/realms/sar/protocol/openid-connect/certs")]
    [InlineData("GET", "/auth/resources/abc/login/sar/css/styles.css")]
    [InlineData("POST", "/auth/realms/sar/login-actions/authenticate?session_code=x")]
    [InlineData("POST", "/auth/realms/sar/protocol/openid-connect/token")]
    public async Task Keycloak_is_reached_under_auth_with_the_path_unchanged(string method, string pathAndQuery)
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(new HttpMethod(method), pathAndQuery);

        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("keycloak", body.GetProperty("upstream").GetString());
        Assert.Equal(pathAndQuery, body.GetProperty("path").GetString() + body.GetProperty("query").GetString());
        Assert.Equal("http", body.GetProperty("forwardedProto").GetString());
        Assert.False(string.IsNullOrEmpty(body.GetProperty("forwardedHost").GetString()), "Keycloak builds its public URLs from the forwarded host");
    }

    /// <summary>Behind Tailscale Serve (dev): with forwarded headers trusted, Keycloak receives https and the original public host.</summary>
    [Fact]
    public async Task Trusted_forwarded_headers_reach_keycloak_as_https_and_the_original_host()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync(trustForwardedHeaders: true);
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/auth/realms/sar/.well-known/openid-configuration");
        request.Headers.Add("X-Forwarded-Proto", "https");
        request.Headers.Add("X-Forwarded-Host", "yossi.tail037128.ts.net:8443");

        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("https", body.GetProperty("forwardedProto").GetString());
        Assert.Equal("yossi.tail037128.ts.net:8443", body.GetProperty("forwardedHost").GetString());
    }

    /// <summary>Default (off): client-supplied forwarded headers are ignored, so a direct client cannot spoof the issuer origin.</summary>
    [Fact]
    public async Task Forwarded_headers_are_ignored_unless_trusted()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/auth/realms/sar/.well-known/openid-configuration");
        request.Headers.Add("X-Forwarded-Proto", "https");
        request.Headers.Add("X-Forwarded-Host", "evil.example");

        using var response = await client.SendAsync(request);

        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("http", body.GetProperty("forwardedProto").GetString());
        Assert.NotEqual("evil.example", body.GetProperty("forwardedHost").GetString());
    }

    /// <summary>S4-11 AC 3: more login attempts per minute from one source than configured are answered 429; the login page itself is not limited.</summary>
    [Fact]
    public async Task Login_attempts_over_the_limit_from_one_source_are_rejected_with_429()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync(loginRateLimitPerMinute: 3);
        using var client = harness.CreateHttpClient();
        var statuses = new List<HttpStatusCode>();
        for (var i = 0; i < 5; i++)
        {
            using var response = await client.PostAsync(
                new Uri("/auth/realms/sar/login-actions/authenticate", UriKind.Relative), new StringContent("username=a"));
            statuses.Add(response.StatusCode);
            if (response.StatusCode == HttpStatusCode.TooManyRequests)
            {
                Assert.True(response.Headers.RetryAfter is not null, "Retry-After");
                var body = await response.Content.ReadFromJsonAsync<JsonElement>();
                Assert.Equal("auth.rate-limited", body.GetProperty("reasonCode").GetString());
            }
        }

        Assert.Equal(
            [HttpStatusCode.OK, HttpStatusCode.OK, HttpStatusCode.OK, HttpStatusCode.TooManyRequests, HttpStatusCode.TooManyRequests],
            statuses);

        // The page, assets, and discovery are not login attempts; the token endpoint shares the window of the login form.
        using var page = await client.GetAsync(new Uri("/auth/realms/sar/protocol/openid-connect/auth?client_id=c2-web", UriKind.Relative));
        using var token = await client.PostAsync(new Uri("/auth/realms/sar/protocol/openid-connect/token", UriKind.Relative), new StringContent("grant_type=password"));
        Assert.Equal(HttpStatusCode.OK, page.StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, token.StatusCode);
    }

    /// <summary>The identity API and the other APIs are never rate limited by the login policy.</summary>
    [Fact]
    public async Task Other_routes_are_not_limited_by_the_login_policy()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync(loginRateLimitPerMinute: 1);
        using var client = harness.CreateHttpClient();

        for (var i = 0; i < 4; i++)
        {
            using var response = await client.GetAsync(new Uri("/v1/me", UriKind.Relative));
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        }
    }

    /// <summary>Keycloak adds its own CORS header for its client web origins: the gateway passes exactly one value (no duplicates).</summary>
    [Fact]
    public async Task A_keycloak_response_carries_one_access_control_allow_origin_header()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/auth/realms/sar/protocol/openid-connect/token");
        request.Headers.Add("Origin", EdgeGatewayTestHarness.AllowedOrigin);

        using var response = await client.SendAsync(request);

        Assert.Equal([EdgeGatewayTestHarness.AllowedOrigin], response.Headers.GetValues("Access-Control-Allow-Origin").ToArray());
    }

    /// <summary>S3-09 AC 1: the C2 reaches the coverage snapshot through the single origin (ICD-002 section 4).</summary>
    [Fact]
    public async Task Coverage_snapshot_is_routed_to_coverage()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();

        using var response = await client.GetAsync(
            new Uri($"/v1/c2/incidents/{IncidentId}/coverage-snapshot", UriKind.Relative));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("coverage", body.GetProperty("upstream").GetString());
        Assert.Equal("GET", body.GetProperty("method").GetString());
        Assert.Equal($"/v1/c2/incidents/{IncidentId}/coverage-snapshot", body.GetProperty("path").GetString());
    }

    /// <summary>
    /// S3-09 AC 1: the C2 reaches the raw tracks through the single origin (ICD-002 section 4.2), with the
    /// repeatable <c>participationId</c> and the <c>fromTime</c> query parameters forwarded unchanged.
    /// </summary>
    [Fact]
    public async Task Raw_tracks_are_routed_to_coverage_with_the_query_unchanged()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        const string query =
            $"?participationId={ParticipationId}&participationId={OtherParticipationId}&fromTime=2026-11-26T10%3A00%3A00Z";

        using var response = await client.GetAsync(
            new Uri($"/v1/c2/incidents/{IncidentId}/tracks{query}", UriKind.Relative));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("coverage", body.GetProperty("upstream").GetString());
        Assert.Equal("GET", body.GetProperty("method").GetString());
        Assert.Equal($"/v1/c2/incidents/{IncidentId}/tracks", body.GetProperty("path").GetString());
        Assert.Equal(query, body.GetProperty("query").GetString());
    }

    /// <summary>
    /// S3-09 AC 2: <c>PUT /v1/incidents/{id}/coverage-settings</c> (ICD-004 v0.2 section 1.6), as the demo
    /// script calls it, reaches <c>operations</c> with its method, the published example body, and the
    /// bearer token unchanged.
    /// </summary>
    [Fact]
    public async Task Coverage_settings_change_is_routed_to_operations()
    {
        var requestBody = await File.ReadAllTextAsync(Path.Combine(
            FindRepoRoot(), "contracts", "examples", "operations.ChangeCoverageSettingsRequest.example.json"));
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(
            HttpMethod.Put,
            $"/v1/incidents/{IncidentId}/coverage-settings")
        {
            Content = new StringContent(requestBody, Encoding.UTF8, "application/json"),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "dev:controller");

        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("operations", body.GetProperty("upstream").GetString());
        Assert.Equal("PUT", body.GetProperty("method").GetString());
        Assert.Equal($"/v1/incidents/{IncidentId}/coverage-settings", body.GetProperty("path").GetString());
        Assert.Equal(requestBody, body.GetProperty("body").GetString());
        Assert.Equal("Bearer dev:controller", body.GetProperty("authorization").GetString());
    }

    [Theory]
    [InlineData($"/v1/c2/incidents/{IncidentId}/coverage-snapshot")]
    [InlineData($"/v1/c2/incidents/{IncidentId}/tracks")]
    public async Task Coverage_endpoints_no_longer_answer_with_the_local_503_stub(string path)
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();

        using var response = await client.GetAsync(new Uri(path, UriKind.Relative));

        Assert.NotEqual(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.NotEqual("application/problem+json", response.Content.Headers.ContentType?.MediaType);
    }

    [Fact]
    public async Task Health_endpoints_answer_through_service_defaults()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();

        using var live = await client.GetAsync(new Uri("/health/live", UriKind.Relative));
        using var ready = await client.GetAsync(new Uri("/health/ready", UriKind.Relative));

        Assert.Equal(HttpStatusCode.OK, live.StatusCode);
        Assert.Equal(HttpStatusCode.OK, ready.StatusCode);
    }

    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Directory.Build.props")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new DirectoryNotFoundException("Could not locate repository root.");
    }

    private const string SubjectId = "44444444-4444-4444-8444-444444444444";
    private const string ReferencePointId = "55555555-5555-4555-8555-555555555555";

    /// <summary>S5-13 AC 1: every new route reaches its service through the single origin, with method, path, query, and the bearer token unchanged.</summary>
    [Theory]
    [InlineData("GET", "/v1/incidents?state=open&limit=20", "operations")]
    [InlineData("GET", $"/v1/incidents/{IncidentId}", "operations")]
    [InlineData("PATCH", $"/v1/incidents/{IncidentId}", "operations")]
    [InlineData("PUT", $"/v1/incidents/{IncidentId}/search-area", "operations")]
    [InlineData("GET", "/v1/catalogs", "operations")]
    [InlineData("POST", $"/v1/incidents/{IncidentId}/reference-points", "operations")]
    [InlineData("PATCH", $"/v1/reference-points/{ReferencePointId}", "operations")]
    [InlineData("GET", $"/v1/incidents/{IncidentId}/subjects", "operations")]
    [InlineData("POST", $"/v1/incidents/{IncidentId}/subjects", "operations")]
    [InlineData("PATCH", $"/v1/subjects/{SubjectId}", "operations")]
    [InlineData("POST", $"/v1/subjects/{SubjectId}/resolve", "operations")]
    [InlineData("PUT", $"/v1/subjects/{SubjectId}/photo", "operations")]
    [InlineData("GET", $"/v1/subjects/{SubjectId}/photo", "operations")]
    [InlineData("DELETE", $"/v1/subjects/{SubjectId}/photo", "operations")]
    [InlineData("POST", $"/v1/incidents/{IncidentId}/end-search", "operations")]
    [InlineData("GET", $"/v1/incidents/{IncidentId}/accountability", "operations")]
    [InlineData("POST", $"/v1/incidents/{IncidentId}/close", "operations")]
    [InlineData("GET", $"/v1/incidents/{IncidentId}/log?type=a&type=b&limit=50", "operations")]
    [InlineData("POST", $"/v1/incidents/{IncidentId}/log", "operations")]
    [InlineData("POST", $"/v1/incidents/{IncidentId}/log/{ReferencePointId}/corrections", "operations")]
    [InlineData("GET", $"/v1/subjects/{SubjectId}/sensitive", "subject-vault")]
    [InlineData("PUT", $"/v1/subjects/{SubjectId}/sensitive", "subject-vault")]
    [InlineData("GET", $"/v1/subjects/{SubjectId}/sensitive-access?limit=10", "subject-vault")]
    public async Task Sprint_5_endpoints_are_reached_through_the_single_origin(string method, string pathAndQuery, string expectedUpstream)
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(new HttpMethod(method), pathAndQuery);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "header.payload.signature");

        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(expectedUpstream, body.GetProperty("upstream").GetString());
        Assert.Equal(method, body.GetProperty("method").GetString());
        Assert.Equal(pathAndQuery, body.GetProperty("path").GetString() + body.GetProperty("query").GetString());
        Assert.Equal("Bearer header.payload.signature", body.GetProperty("authorization").GetString());
    }

    /// <summary>S8-11 AC 1 and 2: field operations reach Operations through the gateway with the user's bearer token unchanged.</summary>
    [Theory]
    [InlineData("GET", "/v1/field/incidents")]
    [InlineData("POST", $"/v1/incidents/{IncidentId}/participations")]
    [InlineData("GET", $"/v1/field/participations/{ParticipationId}")]
    [InlineData("POST", $"/v1/participations/{ParticipationId}/state")]
    public async Task Sprint_8_field_endpoints_are_reached_with_the_bearer_token(string method, string pathAndQuery)
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(new HttpMethod(method), pathAndQuery);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "header.payload.signature");

        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("operations", body.GetProperty("upstream").GetString());
        Assert.Equal(method, body.GetProperty("method").GetString());
        Assert.Equal(pathAndQuery, body.GetProperty("path").GetString() + body.GetProperty("query").GetString());
        Assert.Equal("Bearer header.payload.signature", body.GetProperty("authorization").GetString());
    }

    /// <summary>S15-03: a searcher's own coverage is served by <c>coverage</c>; the rest of the field API stays with <c>operations</c> (see above).</summary>
    [Fact]
    public async Task Own_coverage_is_routed_to_coverage_with_the_bearer_token()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, $"/v1/field/participations/{ParticipationId}/coverage");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "header.payload.signature");

        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("coverage", body.GetProperty("upstream").GetString());
        Assert.Equal($"/v1/field/participations/{ParticipationId}/coverage", body.GetProperty("path").GetString());
        Assert.Equal("Bearer header.payload.signature", body.GetProperty("authorization").GetString());
    }

    private const string TeamId = "66666666-6666-4666-8666-666666666666";
    private const string TaskId = "77777777-7777-4777-8777-777777777777";
    private const string AssignmentId = "88888888-8888-4888-8888-888888888888";
    private const string InvitationId = "99999999-9999-4999-8999-999999999999";

    /// <summary>S6-08 AC 1: every v0.5 endpoint of ICD-004 section 1.1 reaches <c>operations</c> with method, path, query, and the bearer token unchanged.</summary>
    [Theory]
    [InlineData("POST", $"/v1/participations/{ParticipationId}/approve")]
    [InlineData("POST", $"/v1/participations/{ParticipationId}/reject")]
    [InlineData("POST", $"/v1/participations/{ParticipationId}/release")]
    [InlineData("POST", $"/v1/participations/{ParticipationId}/remove")]
    [InlineData("POST", $"/v1/participations/{ParticipationId}/accounted-for")]
    [InlineData("PUT", $"/v1/participations/{ParticipationId}/team")]
    [InlineData("POST", $"/v1/incidents/{IncidentId}/teams")]
    [InlineData("PATCH", $"/v1/teams/{TeamId}")]
    [InlineData("PUT", $"/v1/teams/{TeamId}/leader")]
    [InlineData("POST", $"/v1/teams/{TeamId}/invitations")]
    [InlineData("POST", $"/v1/team-invitations/{InvitationId}/response")]
    [InlineData("POST", $"/v1/incidents/{IncidentId}/tasks")]
    [InlineData("PATCH", $"/v1/tasks/{TaskId}")]
    [InlineData("POST", $"/v1/tasks/{TaskId}/close")]
    [InlineData("POST", $"/v1/tasks/{TaskId}/suspend")]
    [InlineData("POST", $"/v1/tasks/{TaskId}/assignments")]
    [InlineData("POST", $"/v1/assignments/{AssignmentId}/cancel")]
    [InlineData("POST", $"/v1/assignments/{AssignmentId}/response")]
    [InlineData("POST", $"/v1/assignments/{AssignmentId}/outcome")]
    public async Task Sprint_6_endpoints_are_reached_through_the_single_origin(string method, string pathAndQuery)
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        using var request = new HttpRequestMessage(new HttpMethod(method), pathAndQuery);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "header.payload.signature");

        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("operations", body.GetProperty("upstream").GetString());
        Assert.Equal(method, body.GetProperty("method").GetString());
        Assert.Equal(pathAndQuery, body.GetProperty("path").GetString() + body.GetProperty("query").GetString());
        Assert.Equal("Bearer header.payload.signature", body.GetProperty("authorization").GetString());
    }

    /// <summary>S6-08 AC 2: paths that no route names stay <c>404</c>, including look-alike prefixes of the new routes.</summary>
    [Theory]
    [InlineData("/v1/team")]
    [InlineData("/v1/teamsx/1")]
    [InlineData("/v1/task/1")]
    [InlineData("/v1/assignment/1")]
    [InlineData("/v1/tasksx")]
    [InlineData("/v1/unknown")]
    public async Task Paths_that_no_route_names_stay_not_found(string path)
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();

        using var response = await client.GetAsync(path);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    /// <summary>S5-13 AC 3: a photo over 6 MB is rejected at the gateway with 413 and <c>request.too-large</c>; a smaller one passes; other routes keep the default limit.</summary>
    [Fact]
    public async Task A_photo_upload_over_the_limit_is_rejected_at_the_gateway()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();
        var path = $"/v1/subjects/{SubjectId}/photo";

        using var tooLarge = new HttpRequestMessage(HttpMethod.Put, path) { Content = new ByteArrayContent(new byte[(6 * 1024 * 1024) + 1]) };
        using var rejected = await client.SendAsync(tooLarge);
        using var fits = new HttpRequestMessage(HttpMethod.Put, path) { Content = new ByteArrayContent(new byte[(6 * 1024 * 1024) - 1024]) };
        using var accepted = await client.SendAsync(fits);

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, rejected.StatusCode);
        Assert.Equal("application/problem+json", rejected.Content.Headers.ContentType?.MediaType);
        Assert.Equal("request.too-large", (await rejected.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("reasonCode").GetString());
        Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);
        Assert.Equal("operations", (await accepted.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("upstream").GetString());
    }

    [Fact]
    public async Task The_photo_limit_applies_to_the_photo_route_only()
    {
        await using var harness = await EdgeGatewayTestHarness.StartAsync();
        using var client = harness.CreateHttpClient();

        using var request = new HttpRequestMessage(HttpMethod.Post, $"/v1/incidents/{IncidentId}/log") { Content = new ByteArrayContent(new byte[7 * 1024 * 1024]) };
        using var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }
}
