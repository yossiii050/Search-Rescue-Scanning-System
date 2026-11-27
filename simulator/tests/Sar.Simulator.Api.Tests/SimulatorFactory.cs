using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Sar.Contracts;
using Sar.Simulator.Api;

namespace Sar.Simulator.Api.Tests;

/// <summary>The simulator service started in memory; its calls of <c>operations</c> and <c>telemetry</c> go to a <see cref="FakeBackend"/>.</summary>
public sealed class SimulatorFactory : WebApplicationFactory<Program>
{
    public FakeBackend Backend { get; } = new();

    public FakeTokenEndpoint TokenEndpoint { get; } = new(TimeProvider.System);

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        builder.UseEnvironment("Development");
        builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Sar:Simulator:OperationsBaseUrl"] = "http://operations.test",
            ["Sar:Simulator:TelemetryBaseUrl"] = "http://telemetry.test",
            ["Sar:Simulator:TokenEndpoint"] = "http://auth.test/realms/sar/protocol/openid-connect/token",
            ["Sar:Simulator:ClientId"] = "simulator",
            ["Sar:Simulator:ClientSecret"] = "test-simulator-secret",
            ["Sar:Simulator:MaxSearchersPerRun"] = "60",
            ["Sar:Simulator:CollectionStartGraceSec"] = "1",
            ["Sar:Authorization:Development:Enabled"] = "true",
            ["Sar:Authorization:Development:Principals:controller:0"] = "exercise-controller",
            ["Sar:Authorization:Development:Principals:viewer:0"] = "c2-operator",
        }));
        builder.ConfigureServices(services =>
        {
            services.AddHttpClient(ClientCredentialsTokenProvider.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => TokenEndpoint);
            services.AddHttpClient<OperationsClient>().ConfigurePrimaryHttpMessageHandler(() => Backend);
            services.AddHttpClient<TelemetryClient>().ConfigurePrimaryHttpMessageHandler(() => Backend);
        });
    }

    public HttpClient Controller(string principal = "controller")
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Add("X-Dev-Principal", principal);
        return client;
    }
}

public sealed class MutableTimeProvider(DateTimeOffset start) : TimeProvider
{
    private DateTimeOffset _now = start;

    public override DateTimeOffset GetUtcNow() => _now;

    public void Advance(TimeSpan delta) => _now = _now.Add(delta);
}

public sealed class FakeTokenEndpoint(TimeProvider clock, int tokenLifetimeSec = 300) : HttpMessageHandler
{
    private readonly Lock _gate = new();
    private readonly Dictionary<string, DateTimeOffset> _expiries = [];
    private int _issued;

    public int IssuedCount { get { lock (_gate) { return _issued; } } }

    public string? LastForwardedProto { get; private set; }

    public string? LastForwardedHost { get; private set; }

    public bool IsValidNow(string? bearerToken)
    {
        if (string.IsNullOrEmpty(bearerToken))
        {
            return false;
        }

        lock (_gate)
        {
            return _expiries.TryGetValue(bearerToken, out var expiresAt) && clock.GetUtcNow() < expiresAt;
        }
    }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var form = request.Content is null ? string.Empty : await request.Content.ReadAsStringAsync(cancellationToken);
        if (!form.Contains("grant_type=client_credentials", StringComparison.Ordinal) ||
            !form.Contains("client_secret=", StringComparison.Ordinal))
        {
            return new HttpResponseMessage(HttpStatusCode.Unauthorized);
        }

        LastForwardedProto = request.Headers.TryGetValues("X-Forwarded-Proto", out var protos) ? protos.FirstOrDefault() : null;
        LastForwardedHost = request.Headers.TryGetValues("X-Forwarded-Host", out var hosts) ? hosts.FirstOrDefault() : null;

        string token;
        lock (_gate)
        {
            _issued++;
            token = $"sim-token-{_issued}";
            _expiries[token] = clock.GetUtcNow().AddSeconds(tokenLifetimeSec);
        }

        var json = JsonSerializer.Serialize(new { access_token = token, expires_in = tokenLifetimeSec, token_type = "Bearer" });
        return new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json"),
        };
    }
}
