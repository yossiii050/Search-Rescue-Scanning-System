using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using Sar.Authorization.Identity;

namespace Sar.Authorization;

/// <summary>
/// Configuration section <c>Sar:Authorization:Bearer</c>: validation of the Keycloak access token (ADR-0007, D9). The signing keys come
/// from the issuer's JWKS and rotate with it.
/// </summary>
public sealed class BearerOptions
{
    public const string Section = "Sar:Authorization:Bearer";

    /// <summary>The issuer URL of the realm, for example <c>http://keycloak:8080/realms/sar</c>. Empty: bearer tokens are not accepted.</summary>
    public string Authority { get; set; } = string.Empty;

    /// <summary>The issuer value the tokens carry when it differs from <see cref="Authority"/> (the public URL). Defaults to the authority.</summary>
    public string? Issuer { get; set; }

    /// <summary>The audience the tokens must carry (the <c>sar-api</c> audience mapper of the realm).</summary>
    public string Audience { get; set; } = "sar-api";

    /// <summary>Plain HTTP metadata is for local development only.</summary>
    public bool RequireHttpsMetadata { get; set; } = true;

    /// <summary>Allowed clock difference when checking <c>exp</c>.</summary>
    public TimeSpan ClockSkew { get; set; } = TimeSpan.FromSeconds(5);
}

internal static class BearerAuthentication
{
    public const string PolicyScheme = "Sar";
    public const string BearerScheme = "Bearer";

    public static void ConfigureJwtBearer(JwtBearerOptions jwt, BearerOptions bearer)
    {
        jwt.Authority = string.IsNullOrWhiteSpace(bearer.Authority) ? null : bearer.Authority;
        jwt.RequireHttpsMetadata = bearer.RequireHttpsMetadata;
        jwt.MapInboundClaims = false;
        jwt.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidIssuer = bearer.Issuer ?? bearer.Authority,
            ValidateAudience = true,
            ValidAudience = bearer.Audience,
            ValidateLifetime = true,
            ValidAlgorithms = [SecurityAlgorithms.RsaSha256, SecurityAlgorithms.EcdsaSha256],
            RequireExpirationTime = true,
            RequireSignedTokens = true,
            ClockSkew = bearer.ClockSkew,
            NameClaimType = "sub",
        };
        jwt.Events = new JwtBearerEvents
        {
            // Browsers cannot set headers on a WebSocket: the SignalR client sends the token as access_token (hubs only, ICD-002 section 2.2).
            OnMessageReceived = context =>
            {
                if (context.Request.Path.StartsWithSegments("/hubs", StringComparison.OrdinalIgnoreCase)
                    && context.Request.Headers.Authorization.Count == 0
                    && context.Request.Query["access_token"].FirstOrDefault() is { Length: > 0 } token)
                {
                    context.Token = token;
                }

                return Task.CompletedTask;
            },
            OnTokenValidated = async context =>
            {
                if (context.Principal?.Identity is ClaimsIdentity identity)
                {
                    await EnrichAsync(identity, context.HttpContext.RequestServices, context.HttpContext.RequestAborted).ConfigureAwait(false);
                }
            },
        };
    }

    /// <summary>
    /// Adds what the identity read model says about the caller on every request, so a role change or a block applies to the next action
    /// without a new login (NFR-104, FR-108 AC 2). A user unknown to the read model has no bundles and therefore no capabilities (ADR-0019 rule 5).
    /// </summary>
    internal static async Task EnrichAsync(ClaimsIdentity identity, IServiceProvider services, CancellationToken cancellationToken)
    {
        var subject = identity.FindFirst("sub")?.Value;
        var client = identity.FindFirst("azp")?.Value;

        // A service client is a Keycloak service account: its user is named service-account-<clientId>. A human user whose profile has not
        // arrived yet is never mistaken for one, even with a token issued to a service client.
        var isServiceAccount = client is not null
            && string.Equals(identity.FindFirst("preferred_username")?.Value, $"service-account-{client}", StringComparison.Ordinal);
        var store = services.GetRequiredService<IIdentityStore>();
        var options = services.GetRequiredService<IOptions<AuthorizationOptions>>().Value;

        var state = Guid.TryParse(subject, out var userId) ? await store.GetAsync(userId, cancellationToken).ConfigureAwait(false) : null;
        if (state is null && isServiceAccount && options.ServiceClients.TryGetValue(client!, out var clientBundles))
        {
            identity.AddClaim(new Claim(SarClaimTypes.Actor, $"client:{client}"));
            foreach (var bundle in clientBundles)
            {
                identity.AddClaim(new Claim(SarClaimTypes.Bundle, bundle));
            }

            return;
        }

        identity.AddClaim(new Claim(SarClaimTypes.Actor, subject ?? "unknown"));
        if (state is null)
        {
            return;
        }

        if (state.IsBlocked)
        {
            identity.AddClaim(new Claim(SarClaimTypes.Blocked, "true"));
            return;
        }

        foreach (var role in state.GlobalRoles)
        {
            identity.AddClaim(new Claim(SarClaimTypes.Bundle, role));
        }

        identity.AddClaim(new Claim(SarClaimTypes.Bundle, TrustLevels.BundleOf(state.TrustLevel)));
    }

    /// <summary>The development scheme answers its own requests (when enabled); every other request goes to the bearer scheme.</summary>
    public static string SelectScheme(HttpContext context)
    {
        var development = context.RequestServices.GetRequiredService<IOptions<DevelopmentAuthenticationOptions>>().Value;
        if (!development.Enabled)
        {
            return BearerScheme;
        }

        var authorization = context.Request.Headers.Authorization.FirstOrDefault();
        var devHeader = context.Request.Headers.ContainsKey(DevelopmentAuthenticationHandler.Header);
        var devBearer = authorization?.StartsWith("Bearer dev:", StringComparison.Ordinal) == true;
        var devQuery = context.Request.Path.StartsWithSegments("/hubs", StringComparison.OrdinalIgnoreCase)
            && context.Request.Query["access_token"].FirstOrDefault()?.StartsWith("dev:", StringComparison.Ordinal) == true;
        return devHeader || devBearer || devQuery ? DevelopmentAuthenticationHandler.SchemeName : BearerScheme;
    }
}

/// <summary>
/// Re-reads what the identity read model says about the user of a long-lived connection (a SignalR hub): the claims of a connection are fixed when
/// it connects, but a role change or a block applies to the next action, not the next login (FR-108 AC 1, NFR-104).
/// </summary>
public static class PrincipalRefresh
{
    /// <summary>
    /// Replaces the bundle, actor, and blocked claims of a bearer principal with the current ones. A principal without a <c>sub</c> claim (a
    /// development principal) is left as it is.
    /// </summary>
    public static async Task RefreshAsync(ClaimsPrincipal principal, IServiceProvider services, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(principal);
        ArgumentNullException.ThrowIfNull(services);
        if (principal.Identity is not ClaimsIdentity identity || identity.FindFirst("sub") is null)
        {
            return;
        }

        foreach (var claim in identity.FindAll(c => c.Type is SarClaimTypes.Bundle or SarClaimTypes.Actor or SarClaimTypes.Blocked).ToList())
        {
            identity.RemoveClaim(claim);
        }

        await BearerAuthentication.EnrichAsync(identity, services, cancellationToken).ConfigureAwait(false);
    }
}
