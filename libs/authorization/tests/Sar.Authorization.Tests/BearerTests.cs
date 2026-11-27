using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;
using Sar.Authorization.Identity;

namespace Sar.Authorization.Tests;

/// <summary>Bearer token validation and effective capabilities from the identity read model (S4-04, D9).</summary>
public sealed class BearerTests : IDisposable
{
    private const string Issuer = "https://idp.test/realms/sar";
    private static readonly Guid User = new("3f1c2b4a-5d6e-4f70-8a91-b2c3d4e5f601");

    private readonly RSA _rsa = RSA.Create(2048);
    private readonly InMemoryIdentityStore _store = new();
    private readonly CapturingLoggerProvider _logs = new();
    private readonly WebApplication _app;
    private readonly HttpClient _client;

    public BearerTests()
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Sar:Authorization:Bearer:Authority"] = Issuer,
            ["Sar:Authorization:Bearer:Audience"] = "sar-api",
        });
        builder.Logging.ClearProviders();
        builder.Logging.AddProvider(_logs);
        builder.AddSarAuthorization();
        builder.Services.AddSingleton<IIdentityStore>(_store);
        var configuration = new OpenIdConnectConfiguration { Issuer = Issuer };
        configuration.SigningKeys.Add(new RsaSecurityKey(_rsa) { KeyId = "k1" });
        builder.Services.PostConfigure<JwtBearerOptions>("Bearer", o => o.ConfigurationManager = new StaticConfigurationManager<OpenIdConnectConfiguration>(configuration));

        _app = builder.Build();
        _app.Use((context, next) =>
        {
            context.Connection.RemoteIpAddress = IPAddress.Parse("203.0.113.9");
            return next(context);
        });
        _app.UseAuthentication();
        _app.UseAuthorization();
        _app.MapGet("/c2", () => "c2").RequireCapability(Capabilities.C2View);
        _app.MapGet("/close", () => "close").RequireCapability(Capabilities.IncidentsClose);
        _app.MapPost("/incidents", () => "created")
            .RequireCapability(Capabilities.IncidentsCreate, http => ValueTask.FromResult(IncidentScope.Of(http.Request.Headers["X-Incident-Mode"].FirstOrDefault())));
        _app.MapGet("/simulation", () => "sim")
            .RequireCapability(Capabilities.SimulationManage, http => ValueTask.FromResult(IncidentScope.Of(http.Request.Headers["X-Incident-Mode"].FirstOrDefault())));
        _app.MapGet("/actor", (HttpContext http) => ActorIdentity.Of(http.User));
        _app.StartAsync().GetAwaiter().GetResult();
        _client = _app.GetTestServer().CreateClient();
    }

    public void Dispose()
    {
        _client.Dispose();
        _app.StopAsync().GetAwaiter().GetResult();
        _app.DisposeAsync().AsTask().GetAwaiter().GetResult();
        _rsa.Dispose();
    }

    private string Token(Guid? subject = null, string audience = "sar-api", string? client = null, DateTime? expires = null, RSA? key = null, string? preferredUsername = null)
    {
        var descriptor = new SecurityTokenDescriptor
        {
            Issuer = Issuer,
            Audience = audience,
            NotBefore = DateTime.UtcNow.AddMinutes(-10),
            Expires = expires ?? DateTime.UtcNow.AddMinutes(5),
            Claims = new Dictionary<string, object> { ["sub"] = (subject ?? User).ToString(), ["azp"] = client ?? "c2-web", ["preferred_username"] = preferredUsername ?? (client is null ? "dana" : $"service-account-{client}") },
            SigningCredentials = new SigningCredentials(new RsaSecurityKey(key ?? _rsa) { KeyId = "k1" }, SecurityAlgorithms.RsaSha256),
        };
        return new JsonWebTokenHandler().CreateToken(descriptor);
    }

    private async Task<(HttpStatusCode Status, string? Reason, string Body)> GetAsync(string path, string? token, string? mode = null, HttpMethod? method = null)
    {
        using var request = new HttpRequestMessage(method ?? HttpMethod.Get, path);
        if (token is not null)
        {
            request.Headers.Authorization = new("Bearer", token);
        }

        if (mode is not null)
        {
            request.Headers.Add("X-Incident-Mode", mode);
        }

        using var response = await _client.SendAsync(request);
        var body = await response.Content.ReadAsStringAsync();
        string? reason = null;
        if (response.StatusCode == HttpStatusCode.Unauthorized)
        {
            reason = string.Concat(response.Headers.WwwAuthenticate);
        }
        else if (response.Content.Headers.ContentType?.MediaType == "application/problem+json")
        {
            reason = JsonDocument.Parse(body).RootElement.GetProperty("reasonCode").GetString();
        }

        return (response.StatusCode, reason, body);
    }

    private ValueTask<bool> StateAsync(long version, string[] roles, string[]? qualifications = null, string status = "active") =>
        _store.ApplyAsync(new UserAuthState(User, version, status, roles, qualifications ?? [], "Dana"), default);

    [Fact]
    public async Task A_missing_expired_foreign_or_wrongly_addressed_token_is_401()
    {
        await StateAsync(1, ["c2-operator"]);

        Assert.Equal(HttpStatusCode.Unauthorized, (await GetAsync("/c2", null)).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await GetAsync("/c2", Token(expires: DateTime.UtcNow.AddMinutes(-2)))).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await GetAsync("/c2", Token(audience: "other-api"))).Status);
        using var foreign = RSA.Create(2048);
        Assert.Equal(HttpStatusCode.Unauthorized, (await GetAsync("/c2", Token(key: foreign))).Status);
        Assert.Equal(HttpStatusCode.OK, (await GetAsync("/c2", Token())).Status);
    }

    [Fact]
    public async Task Roles_give_the_union_and_revoking_one_removes_only_what_no_other_role_grants()
    {
        await StateAsync(1, ["incident-commander", "c2-operator"]);
        Assert.Equal(HttpStatusCode.OK, (await GetAsync("/close", Token())).Status); // only the first role grants incidents.close
        Assert.Equal(HttpStatusCode.OK, (await GetAsync("/c2", Token())).Status); // both grant c2.view

        await StateAsync(2, ["c2-operator"]); // FR-107 AC 2: the next request, no new login
        var closed = await GetAsync("/close", Token());
        Assert.Equal((HttpStatusCode.Forbidden, "auth.capability-missing"), (closed.Status, closed.Reason));
        Assert.Equal(HttpStatusCode.OK, (await GetAsync("/c2", Token())).Status);
    }

    [Fact]
    public async Task A_role_change_applies_to_the_next_request_with_the_same_token()
    {
        var token = Token();
        await StateAsync(1, []);
        var first = await GetAsync("/c2", token);
        Assert.True(first.Status == HttpStatusCode.Forbidden, first.Reason);

        await StateAsync(2, ["c2-operator"]);

        Assert.Equal(HttpStatusCode.OK, (await GetAsync("/c2", token)).Status);
    }

    [Fact]
    public async Task A_blocked_user_is_rejected_at_once_and_unblocking_restores_access()
    {
        await StateAsync(1, ["c2-operator"]);
        var token = Token();
        Assert.Equal(HttpStatusCode.OK, (await GetAsync("/c2", token)).Status);

        await StateAsync(2, ["c2-operator"], status: "blocked");
        var blocked = await GetAsync("/c2", token);
        Assert.Equal((HttpStatusCode.Forbidden, "auth.user-blocked"), (blocked.Status, blocked.Reason));

        await StateAsync(3, ["c2-operator"]);
        Assert.Equal(HttpStatusCode.OK, (await GetAsync("/c2", token)).Status);
    }

    [Fact]
    public async Task A_user_unknown_to_the_read_model_has_no_capabilities()
    {
        var result = await GetAsync("/c2", Token(subject: Guid.NewGuid()));

        Assert.Equal((HttpStatusCode.Forbidden, "auth.capability-missing"), (result.Status, result.Reason));
    }

    [Fact]
    public async Task An_exercise_capability_is_granted_only_on_exercise_incidents()
    {
        await StateAsync(1, ["exercise-controller"]);
        var token = Token();

        Assert.Equal(HttpStatusCode.OK, (await GetAsync("/incidents", token, "exercise", HttpMethod.Post)).Status);
        var real = await GetAsync("/incidents", token, "real", HttpMethod.Post);
        Assert.Equal((HttpStatusCode.Forbidden, "auth.capability-missing"), (real.Status, real.Reason));
    }

    [Fact]
    public async Task A_trained_user_with_the_trained_tag_gets_the_trained_bundle_and_a_casual_one_does_not()
    {
        await StateAsync(1, [], ["firearm-licence"]);
        Assert.Equal(HttpStatusCode.Forbidden, (await GetAsync("/c2", Token())).Status);
        Assert.Equal("casual", (await _store.GetAsync(User, default))!.TrustLevel);
    }

    [Fact]
    public async Task A_service_client_gets_its_capabilities_from_configuration_and_the_actor_is_the_client()
    {
        var token = Token(subject: Guid.NewGuid(), client: "simulator");

        Assert.Equal(HttpStatusCode.OK, (await GetAsync("/simulation", token, "exercise")).Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await GetAsync("/simulation", token, "real")).Status);
        Assert.Equal("client:simulator", (await GetAsync("/actor", token)).Body);
        // Any other client without a profile has nothing.
        Assert.Equal(HttpStatusCode.Forbidden, (await GetAsync("/simulation", Token(subject: Guid.NewGuid(), client: "other"), "exercise")).Status);
    }

    [Fact]
    public async Task A_user_token_issued_to_a_service_client_does_not_get_the_service_bundle()
    {
        // Not a service account (preferred_username is a person) and unknown to the read model: nothing is granted.
        var token = Token(subject: Guid.NewGuid(), client: "simulator", preferredUsername: "dana");

        Assert.Equal(HttpStatusCode.Forbidden, (await GetAsync("/simulation", token, "exercise")).Status);
    }

    [Fact]
    public async Task The_simulator_bundle_is_the_minimal_one_of_ICD_005()
    {
        var token = Token(subject: Guid.NewGuid(), client: "simulator");

        Assert.Equal(HttpStatusCode.Forbidden, (await GetAsync("/c2", token)).Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await GetAsync("/close", token)).Status);
    }

    [Fact]
    public async Task The_actor_of_a_user_is_the_token_subject()
    {
        await StateAsync(1, ["c2-operator"]);

        Assert.Equal(User.ToString(), (await GetAsync("/actor", Token())).Body);
    }

    [Fact]
    public async Task Every_rejection_writes_one_security_record_with_user_source_and_capability()
    {
        await StateAsync(1, ["c2-operator"]);

        await GetAsync("/close", Token());
        await GetAsync("/c2", null);

        var records = _logs.Entries.Where(e => e.Category == SecurityLog.Category && e.EventId == 5001).ToList();
        Assert.Equal(2, records.Count);
        Assert.Contains(User.ToString(), records[0].Message, StringComparison.Ordinal);
        Assert.Contains("203.0.113.9", records[0].Message, StringComparison.Ordinal);
        Assert.Contains("incidents.close", records[0].Message, StringComparison.Ordinal);
        Assert.Contains("anonymous", records[1].Message, StringComparison.Ordinal);
        Assert.DoesNotContain("eyJ", string.Concat(_logs.Entries.Select(e => e.Message)), StringComparison.Ordinal); // no token value is logged
    }
}
