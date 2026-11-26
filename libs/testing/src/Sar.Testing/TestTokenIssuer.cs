using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

namespace Sar.Testing;

/// <summary>
/// Signs access tokens with a key of the test, shaped like the tokens of the Keycloak realm <c>sar</c> (issuer, audience <c>sar-api</c>, <c>sub</c>,
/// <c>azp</c>, <c>preferred_username</c>), and makes a service trust that key instead of a Keycloak. It lets a test mint an expired token or a token of
/// any user without a Keycloak container; the real realm is covered by tests with <see cref="KeycloakFixture"/>. S4-09.
/// </summary>
public sealed class TestTokenIssuer : IDisposable
{
    public const string Issuer = "https://idp.test/realms/sar";
    public const string Audience = "sar-api";

    private readonly RSA _key = RSA.Create(2048);

    /// <summary>Configuration settings that point bearer validation at <see cref="Issuer"/>; add them to the service's configuration.</summary>
    public static Dictionary<string, string?> Settings => new()
    {
        ["Sar:Authorization:Bearer:Authority"] = Issuer,
        ["Sar:Authorization:Bearer:Audience"] = Audience,
        ["Sar:Authorization:Bearer:RequireHttpsMetadata"] = "false",
        ["Sar:Authorization:Bearer:ClockSkew"] = "00:00:00",
    };

    /// <summary>Makes the bearer scheme of the service validate against this issuer's key (no network).</summary>
    public void Trust(IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        var configuration = new OpenIdConnectConfiguration { Issuer = Issuer };
        configuration.SigningKeys.Add(new RsaSecurityKey(_key) { KeyId = "test" });
        services.PostConfigure<JwtBearerOptions>("Bearer", o => o.ConfigurationManager = new StaticConfigurationManager<OpenIdConnectConfiguration>(configuration));
    }

    /// <summary>A user token. <paramref name="lifetime"/> negative gives an expired token.</summary>
    public string User(Guid subject, TimeSpan? lifetime = null) => Mint(subject, "c2-web", $"user-{subject:N}"[..13], lifetime);

    /// <summary>The token of a service client (client credentials): a Keycloak service account.</summary>
    public string Client(string clientId, Guid? subject = null, TimeSpan? lifetime = null) => Mint(subject ?? Guid.NewGuid(), clientId, $"service-account-{clientId}", lifetime);

    private string Mint(Guid subject, string client, string preferredUsername, TimeSpan? lifetime)
    {
        var life = lifetime ?? TimeSpan.FromMinutes(5);
        var now = DateTime.UtcNow;
        var expires = now + life;
        var descriptor = new SecurityTokenDescriptor
        {
            Issuer = Issuer,
            Audience = Audience,
            NotBefore = life < TimeSpan.Zero ? expires.AddMinutes(-10) : now.AddMinutes(-1),
            IssuedAt = life < TimeSpan.Zero ? expires.AddMinutes(-10) : now.AddMinutes(-1),
            Expires = expires,
            Claims = new Dictionary<string, object> { ["sub"] = subject.ToString(), ["azp"] = client, ["preferred_username"] = preferredUsername },
            SigningCredentials = new SigningCredentials(new RsaSecurityKey(_key) { KeyId = "test" }, SecurityAlgorithms.RsaSha256),
        };
        return new JsonWebTokenHandler().CreateToken(descriptor);
    }

    public void Dispose() => _key.Dispose();
}
