using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Sar.Authorization;

/// <summary>
/// Configuration section <c>Sar:Authorization:Development</c>: a temporary authentication handler until the identity
/// sprint (D5, architecture section 10). It only replaces authentication; capability checks stay the real ones.
/// </summary>
public sealed class DevelopmentAuthenticationOptions
{
    public const string Section = "Sar:Authorization:Development";

    /// <summary>Off by default. Turning it on outside the <c>Development</c> environment makes the service refuse to start.</summary>
    public bool Enabled { get; set; }

    /// <summary>Development principals by name (for example the dev user and the <c>simulator</c> client): the bundles each one holds.</summary>
    public Dictionary<string, List<string>> Principals { get; set; } = new(StringComparer.Ordinal);
}

internal sealed class DevelopmentAuthenticationValidator(IHostEnvironment environment) : IValidateOptions<DevelopmentAuthenticationOptions>
{
    public ValidateOptionsResult Validate(string? name, DevelopmentAuthenticationOptions options) =>
        options.Enabled && !environment.IsDevelopment()
            ? ValidateOptionsResult.Fail(
                $"Configuration '{DevelopmentAuthenticationOptions.Section}:Enabled' is invalid: development authentication must not be enabled in the '{environment.EnvironmentName}' environment.")
            : ValidateOptionsResult.Success;
}

/// <summary>
/// Authenticates a request that carries <c>X-Dev-Principal: &lt;name&gt;</c> (or <c>Authorization: Bearer dev:&lt;name&gt;</c>) as the
/// configured development principal. Unknown names are not authenticated.
/// </summary>
public sealed class DevelopmentAuthenticationHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> schemeOptions,
    ILoggerFactory logger,
    UrlEncoder encoder,
    IOptions<DevelopmentAuthenticationOptions> development,
    IHostEnvironment environment)
    : AuthenticationHandler<AuthenticationSchemeOptions>(schemeOptions, logger, encoder)
{
    public const string SchemeName = "SarDevelopment";
    public const string Header = "X-Dev-Principal";

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        // Defense in depth: the startup validation already refuses this combination.
        if (!development.Value.Enabled || !environment.IsDevelopment())
        {
            return Task.FromResult(AuthenticateResult.NoResult());
        }

        var name = Request.Headers[Header].FirstOrDefault();
        if (string.IsNullOrEmpty(name) && Request.Headers.Authorization.FirstOrDefault() is { } auth && auth.StartsWith("Bearer dev:", StringComparison.Ordinal))
        {
            name = auth["Bearer dev:".Length..];
        }

        // Browsers cannot set headers on a WebSocket: the SignalR client sends the token as the access_token query parameter (hubs only).
        if (string.IsNullOrEmpty(name) && Request.Path.StartsWithSegments("/hubs", StringComparison.OrdinalIgnoreCase)
            && Request.Query["access_token"].FirstOrDefault() is { } queryToken && queryToken.StartsWith("dev:", StringComparison.Ordinal))
        {
            name = queryToken["dev:".Length..];
        }

        if (string.IsNullOrEmpty(name))
        {
            return Task.FromResult(AuthenticateResult.NoResult());
        }

        if (!development.Value.Principals.TryGetValue(name, out var bundles))
        {
            return Task.FromResult(AuthenticateResult.Fail("Unknown development principal."));
        }

        var identity = new ClaimsIdentity(SchemeName, ClaimTypes.Name, ClaimTypes.Role);
        identity.AddClaim(new Claim(ClaimTypes.Name, name));
        identity.AddClaim(new Claim(SarClaimTypes.Actor, $"dev:{name}"));
        foreach (var bundle in bundles)
        {
            identity.AddClaim(new Claim(SarClaimTypes.Bundle, bundle));
        }

        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName)));
    }
}
