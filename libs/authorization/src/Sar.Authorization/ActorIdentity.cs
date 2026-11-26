using System.Security.Claims;

namespace Sar.Authorization;

/// <summary>The actor identifier of a caller (ICD-005 section 1.8, ICD-004 v0.3 section 1.7): the value services store as <c>changedBy</c>.</summary>
public static class ActorIdentity
{
    /// <summary>The token <c>sub</c> for a user, <c>client:&lt;clientId&gt;</c> for a service client; null for an unauthenticated caller.</summary>
    public static string? Of(ClaimsPrincipal? principal) =>
        principal?.Identity?.IsAuthenticated == true ? principal.FindFirst(SarClaimTypes.Actor)?.Value ?? principal.Identity.Name : null;
}
