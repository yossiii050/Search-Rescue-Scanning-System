using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Sar.Authorization;
using Sar.Identity.Application;

namespace Sar.Identity.Api;

internal static class MeEndpoints
{
    public static IEndpointRouteBuilder MapMeEndpoints(this IEndpointRouteBuilder routes)
    {
        routes.MapGet("/v1/me", GetMeAsync).WithMetadata(new AuthenticatedOnly());
        return routes;
    }

    /// <summary>Own profile and effective capabilities; provisions the profile on the first call (ADR-0019 rule 2).</summary>
    private static async Task<IResult> GetMeAsync(HttpContext http, ProvisioningService provisioning, UserAdministrationService catalog, UserMapper mapper, CancellationToken cancellationToken)
    {
        if (http.User.Identity?.IsAuthenticated != true || !Guid.TryParse(http.User.FindFirst("sub")?.Value, out var userId))
        {
            return Problem(StatusCodes.Status401Unauthorized, IdentityReasonCodes.Unauthenticated);
        }

        if (http.User.HasClaim(SarClaimTypes.Blocked, "true"))
        {
            return Problem(StatusCodes.Status403Forbidden, IdentityReasonCodes.UserBlocked);
        }

        var result = await provisioning.GetOrProvisionAsync(userId, cancellationToken);
        return result.Status switch
        {
            ProvisioningStatus.Ready when result.Profile!.IsBlocked => Problem(StatusCodes.Status403Forbidden, IdentityReasonCodes.UserBlocked),
            ProvisioningStatus.Ready => Results.Ok(mapper.ToMe(result.Profile!, await catalog.GetCatalogAsync(cancellationToken))),
            ProvisioningStatus.KeycloakUnavailable => Problem(StatusCodes.Status503ServiceUnavailable, IdentityReasonCodes.KeycloakUnavailable),
            _ => Problem(StatusCodes.Status404NotFound, IdentityReasonCodes.UserNotFound),
        };
    }

    private static IResult Problem(int status, string reasonCode)
    {
        var problem = new ProblemDetails { Status = status };
        problem.Extensions["reasonCode"] = reasonCode;
        return Results.Problem(problem);
    }
}
