using Sar.Authorization;
using Sar.Contracts;
using Sar.Identity.Application;

namespace Sar.Identity.Api;

/// <summary>The qualification catalog (ICD-005 section 1.1, FR-109).</summary>
internal static class QualificationEndpoints
{
    public static IEndpointRouteBuilder MapQualificationEndpoints(this IEndpointRouteBuilder routes)
    {
        // Two capabilities open the read; the endpoint checks them itself so a holder of either is not logged as denied.
        routes.MapGet("/v1/qualifications", GetCatalogAsync).DeclareCapability(Capabilities.UsersView);
        routes.MapPost("/v1/qualifications", AddTagAsync).RequireCapability(Capabilities.QualificationsCatalogManage);
        return routes;
    }

    private static async Task<IResult> GetCatalogAsync(HttpContext http, UserAdministrationService service, CancellationToken cancellationToken)
    {
        var evaluator = http.RequestServices.GetRequiredService<ICapabilityEvaluator>();
        var allowed = evaluator.Evaluate(http.User, Capabilities.UsersView, IncidentScope.None).Granted
            || evaluator.Evaluate(http.User, Capabilities.QualificationsCatalogManage, IncidentScope.None).Granted;
        if (!allowed)
        {
            return CapabilityGuard.Check(http, Capabilities.UsersView, IncidentScope.None) ?? Results.Forbid();
        }

        return Results.Ok(IdentityEvents.ToContract(await service.GetCatalogAsync(cancellationToken)));
    }

    private static async Task<IResult> AddTagAsync(HttpContext http, UserAdministrationService service, CancellationToken cancellationToken)
    {
        var body = await UserAdministrationEndpoints.ReadAsync<CreateQualificationRequest>(http, cancellationToken);
        if (body is null || string.IsNullOrEmpty(body.Code))
        {
            return IdentityProblems.SchemaInvalid();
        }

        var result = await service.AddTagAsync(body.Code, body.Sensitive, ActorIdentity.Of(http.User)!, cancellationToken);
        return IdentityProblems.For(result.Status, null, result.Value, "code")
            ?? Results.Created("/v1/qualifications", IdentityEvents.ToContract(result.Catalog!));
    }
}
