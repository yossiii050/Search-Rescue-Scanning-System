using System.Security.Claims;
using Microsoft.Extensions.Options;

namespace Sar.Authorization;

/// <summary>Claim type that carries the bundle names of a principal (set by the authentication handler).</summary>
public static class SarClaimTypes
{
    public const string Bundle = "sar:bundle";
}

/// <summary>Outcome of an authorization check.</summary>
/// <param name="Granted">True when the principal holds the capability in this scope.</param>
/// <param name="Reason">Reason code when denied: <c>auth.unauthenticated</c>, <c>capability.missing</c>, or <c>capability.scope-not-satisfied</c>.</param>
public readonly record struct AuthorizationDecision(bool Granted, string? Reason)
{
    public static AuthorizationDecision Allow { get; } = new(true, null);

    public static AuthorizationDecision Deny(string reason) => new(false, reason);
}

/// <summary>Decides whether a principal may perform an action (ADR-0013 rule 1: by capability, never by role).</summary>
public interface ICapabilityEvaluator
{
    AuthorizationDecision Evaluate(ClaimsPrincipal principal, string capability, IncidentScope scope);
}

/// <summary>
/// Effective capabilities are the union of the grants of the principal's bundles (ADR-0013 rule 3). A grant with scope
/// <see cref="CapabilityScope.Exercise"/> counts only when the incident is in Exercise mode; if some bundle grants the
/// capability unrestricted, the scope does not matter.
/// </summary>
public sealed class CapabilityEvaluator(IOptions<AuthorizationOptions> options) : ICapabilityEvaluator
{
    private readonly AuthorizationOptions _options = options.Value;

    public AuthorizationDecision Evaluate(ClaimsPrincipal principal, string capability, IncidentScope scope)
    {
        ArgumentNullException.ThrowIfNull(principal);
        if (principal.Identity?.IsAuthenticated != true)
        {
            return AuthorizationDecision.Deny(DenyReasons.Unauthenticated);
        }

        var held = false;
        foreach (var bundle in principal.FindAll(SarClaimTypes.Bundle).Select(c => c.Value))
        {
            if (!_options.Bundles.TryGetValue(bundle, out var grants))
            {
                continue;
            }

            foreach (var grant in grants.Where(g => string.Equals(g.Capability, capability, StringComparison.Ordinal)))
            {
                held = true;
                if (grant.Scope == CapabilityScope.Unrestricted || (grant.Scope == CapabilityScope.Exercise && scope.IsExercise))
                {
                    return AuthorizationDecision.Allow;
                }
            }
        }

        return AuthorizationDecision.Deny(held ? DenyReasons.ScopeNotSatisfied : DenyReasons.CapabilityMissing);
    }
}

/// <summary>Reason codes of denials (no display text, ADR-0004 rule 7).</summary>
public static class DenyReasons
{
    public const string Unauthenticated = "auth.token-invalid";
    public const string CapabilityMissing = "capability.missing";
    public const string ScopeNotSatisfied = "capability.scope-not-satisfied";
}
