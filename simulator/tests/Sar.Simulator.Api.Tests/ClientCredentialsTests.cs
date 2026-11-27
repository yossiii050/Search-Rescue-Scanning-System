using System.Net;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;
using Sar.Simulator.Api;

namespace Sar.Simulator.Api.Tests;

/// <summary>
/// Verifies S4-12 acceptance criteria: proactive token refresh over 30+ minutes (6 token lifetimes),
/// startup refusal without a client secret, public-origin header forwarding, and control API capability checks.
/// </summary>
public sealed class ClientCredentialsTests
{
    [Fact]
    public async Task Thirty_minute_run_across_six_token_lifetimes_never_fails_on_expired_token()
    {
        var clock = new MutableTimeProvider(new DateTimeOffset(2026, 11, 27, 12, 0, 0, TimeSpan.Zero));
        using var tokenEndpoint = new FakeTokenEndpoint(clock, tokenLifetimeSec: 300);
        using var httpFactory = new SingleHandlerHttpClientFactory(tokenEndpoint);
        var options = Options.Create(new SimulatorOptions
        {
            OperationsBaseUrl = "http://operations.test",
            TelemetryBaseUrl = "http://telemetry.test",
            TokenEndpoint = "http://auth.test/realms/sar/protocol/openid-connect/token",
            ClientId = "simulator",
            ClientSecret = "test-secret",
            TokenRefreshAheadSec = 30,
        });

        using var provider = new ClientCredentialsTokenProvider(httpFactory, options, clock);
        var rejectedExpired = 0;
        using var backend = new DelegateHandler(req =>
        {
            var token = req.Headers.Authorization?.Parameter;
            if (!tokenEndpoint.IsValidNow(token))
            {
                rejectedExpired++;
                return new HttpResponseMessage(HttpStatusCode.Unauthorized);
            }

            return new HttpResponseMessage(HttpStatusCode.OK);
        });
        using var handler = new ClientCredentialsHandler(provider) { InnerHandler = backend };
        using var client = new HttpClient(handler);

        // 36 calls spaced 50 s apart = 30 minutes (6 × 5-minute token lifetimes).
        for (var step = 0; step < 36; step++)
        {
            using var response = await client.PostAsync(
                new Uri("http://telemetry.test/v1/telemetry/batches"),
                new StringContent("{}", Encoding.UTF8, "application/json"));

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            clock.Advance(TimeSpan.FromSeconds(50));
        }

        Assert.Equal(0, rejectedExpired);
        Assert.InRange(tokenEndpoint.IssuedCount, 6, 8);
    }

    [Fact]
    public async Task Handler_invalidates_and_retries_once_on_401()
    {
        var clock = new MutableTimeProvider(new DateTimeOffset(2026, 11, 27, 12, 0, 0, TimeSpan.Zero));
        using var tokenEndpoint = new FakeTokenEndpoint(clock, tokenLifetimeSec: 300);
        using var httpFactory = new SingleHandlerHttpClientFactory(tokenEndpoint);
        var options = Options.Create(new SimulatorOptions
        {
            OperationsBaseUrl = "http://operations.test",
            TelemetryBaseUrl = "http://telemetry.test",
            TokenEndpoint = "http://auth.test/realms/sar/protocol/openid-connect/token",
            ClientId = "simulator",
            ClientSecret = "test-secret",
        });

        using var provider = new ClientCredentialsTokenProvider(httpFactory, options, clock);
        var attempts = 0;
        using var backend = new DelegateHandler(req =>
        {
            attempts++;
            return attempts == 1
                ? new HttpResponseMessage(HttpStatusCode.Unauthorized)
                : new HttpResponseMessage(HttpStatusCode.OK);
        });
        using var handler = new ClientCredentialsHandler(provider) { InnerHandler = backend };
        using var client = new HttpClient(handler);

        using var response = await client.PostAsync(
            new Uri("http://operations.test/v1/incidents/00000000-0000-0000-0000-000000000001/simulated-participations"),
            new StringContent("{\"displayName\":\"S1\"}", Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(2, attempts);
        Assert.Equal(2, tokenEndpoint.IssuedCount);
    }

    [Fact]
    public async Task Token_request_forwards_public_origin_when_configured()
    {
        var clock = new MutableTimeProvider(new DateTimeOffset(2026, 11, 27, 12, 0, 0, TimeSpan.Zero));
        using var tokenEndpoint = new FakeTokenEndpoint(clock, tokenLifetimeSec: 300);
        using var httpFactory = new SingleHandlerHttpClientFactory(tokenEndpoint);
        var options = Options.Create(new SimulatorOptions
        {
            OperationsBaseUrl = "http://operations.test",
            TelemetryBaseUrl = "http://telemetry.test",
            TokenEndpoint = "http://keycloak:8080/auth/realms/sar/protocol/openid-connect/token",
            ClientId = "simulator",
            ClientSecret = "test-secret",
            TokenPublicOrigin = "http://localhost:5000",
        });

        using var provider = new ClientCredentialsTokenProvider(httpFactory, options, clock);
        var token = await provider.GetTokenAsync(CancellationToken.None);

        Assert.Equal("sim-token-1", token);
        Assert.Equal("http", tokenEndpoint.LastForwardedProto);
        Assert.Equal("localhost:5000", tokenEndpoint.LastForwardedHost);
    }

    [Fact]
    public void Simulator_refuses_to_start_without_client_secret()
    {
        using var factory = new MissingSecretSimulatorFactory();
        var error = Assert.Throws<OptionsValidationException>(() => factory.CreateClient());
        Assert.Contains("ClientSecret", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Control_api_rejects_unauthenticated_and_non_simulation_callers()
    {
        using var factory = new SimulatorFactory();

        using var anonymous = factory.CreateClient();
        using var anonResp = await anonymous.GetAsync(new Uri("/v1/simulator/runs", UriKind.Relative));
        Assert.Equal(HttpStatusCode.Unauthorized, anonResp.StatusCode);

        using var viewer = factory.Controller("viewer");
        using var viewerResp = await viewer.GetAsync(new Uri("/v1/simulator/runs", UriKind.Relative));
        Assert.Equal(HttpStatusCode.Forbidden, viewerResp.StatusCode);

        using var controller = factory.Controller("controller");
        using var okResp = await controller.GetAsync(new Uri("/v1/simulator/runs", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, okResp.StatusCode);
    }

    private sealed class MissingSecretSimulatorFactory : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Development");
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Sar:Simulator:OperationsBaseUrl"] = "http://operations.test",
                ["Sar:Simulator:TelemetryBaseUrl"] = "http://telemetry.test",
                ["Sar:Simulator:TokenEndpoint"] = "http://auth.test/realms/sar/protocol/openid-connect/token",
                ["Sar:Simulator:ClientId"] = "simulator",
                ["Sar:Simulator:ClientSecret"] = "",
            }));
        }
    }

    private sealed class DelegateHandler(Func<HttpRequestMessage, HttpResponseMessage> responder) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(responder(request));
    }

    private sealed class SingleHandlerHttpClientFactory(HttpMessageHandler handler) : IHttpClientFactory, IDisposable
    {
        private readonly HttpClient _client = new(handler, disposeHandler: false);

        public HttpClient CreateClient(string name) => _client;

        public void Dispose() => _client.Dispose();
    }
}
