using System.Security.Claims;
using Microsoft.Extensions.Options;

namespace Sar.Authorization;

/// <summary>Claim type that carries the bundle names of a principal (set by the authentication handler).</summary>
public static class SarClaimTypes
{
    public const string Bundle = "sar:bundle";

    /// <summary>Actor identifier of the caller (ICD-005 section 1.8): the user's <c>sub</c> or <c>client:&lt;clientId&gt;</c>.</summary>
    public const string Actor = "sar:actor";

    /// <summary>Present (value <c>true</c>) when the identity read model says the user is blocked.</summary>
    public const string Blocked = "sar:blocked";
}

/// <summary>Outcome of an authorization check.</summary>
/// <param name="Granted">True when the principal holds the capability in this scope.</param>
/// <param name="Reason">Reason code when denied (ICD-005 section 1.9): <c>auth.unauthenticated</c>, <c>auth.user-blocked</c>, or <c>auth.capability-missing</c>.</param>
/// <param name="RequiredScope">With <c>auth.capability-missing</c>: the scope (<c>exercise</c>) under which the caller holds the capability, when the target does not satisfy it; otherwise null.</param>
public readonly record struct AuthorizationDecision(bool Granted, string? Reason, string? RequiredScope = null)
{
    public static AuthorizationDecision Allow { get; } = new(true, null);

    public static AuthorizationDecision Deny(string reason, string? requiredScope = null) => new(false, reason, requiredScope);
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

        if (principal.HasClaim(SarClaimTypes.Blocked, "true"))
        {
            return AuthorizationDecision.Deny(DenyReasons.UserBlocked);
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

        return held
            ? AuthorizationDecision.Deny(DenyReasons.CapabilityMissing, DenyReasons.ExerciseScope)
            : AuthorizationDecision.Deny(DenyReasons.CapabilityMissing);
    }
}

/// <summary>Reason codes of denials (no display text, ADR-0004 rule 7).</summary>
public static class DenyReasons
{
    public const string Unauthenticated = "auth.unauthenticated";
    public const string CapabilityMissing = "auth.capability-missing";
    public const string UserBlocked = "auth.user-blocked";

    /// <summary>Value of <c>requiredScope</c> for a capability held only in Exercise incidents.</summary>
    public const string ExerciseScope = "exercise";
}
