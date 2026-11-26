using System.Text.Json;
using Sar.Authorization;
using Sar.Contracts;
using Sar.Identity.Application;
using Sar.Identity.Domain;

namespace Sar.Identity.Api;

/// <summary>Role and qualification assignment (ICD-005 section 1.1, FR-108, FR-110). Handlers bind nothing, so the capability check answers before the body is read.</summary>
internal static class UserAdministrationEndpoints
{
    public static IEndpointRouteBuilder MapUserAdministrationEndpoints(this IEndpointRouteBuilder routes)
    {
        routes.MapPut("/v1/users/{userId:guid}/roles", ReplaceRolesAsync).RequireCapability(Capabilities.UsersRolesManage);
        routes.MapPut("/v1/users/{userId:guid}/qualifications", ReplaceQualificationsAsync).RequireCapability(Capabilities.UsersQualificationsManage);
        return routes;
    }

    private static async Task<IResult> ReplaceRolesAsync(HttpContext http, UserAdministrationService service, UserMapper mapper, CancellationToken cancellationToken)
    {
        var body = await ReadAsync<ReplaceRolesRequest>(http, cancellationToken);
        if (body?.Roles is null || !TryUserId(http, out var userId))
        {
            return IdentityProblems.SchemaInvalid();
        }

        var result = await service.ReplaceRolesAsync(userId, [.. body.Roles], body.ExpectedVersion, ActorIdentity.Of(http.User)!, cancellationToken);
        return IdentityProblems.For(result.Status, result.Conflict, result.Value, "roles") ?? await UserAsync(http, service, result.Profile!, cancellationToken);
    }

    private static async Task<IResult> ReplaceQualificationsAsync(HttpContext http, UserAdministrationService service, CancellationToken cancellationToken)
    {
        var body = await ReadAsync<ReplaceQualificationsRequest>(http, cancellationToken);
        if (body?.Codes is null || !TryUserId(http, out var userId))
        {
            return IdentityProblems.SchemaInvalid();
        }

        var result = await service.ReplaceQualificationsAsync(userId, [.. body.Codes], body.ExpectedVersion, ActorIdentity.Of(http.User)!, cancellationToken);
        return IdentityProblems.For(result.Status, result.Conflict, result.Value, "codes") ?? await UserAsync(http, service, result.Profile!, cancellationToken);
    }

    /// <summary>The updated user as the caller may see it: sensitive tags only for holders of <c>users.view</c> or <c>c2.view</c>, or the user themselves (ICD-005 section 1.7).</summary>
    private static async Task<IResult> UserAsync(HttpContext http, UserAdministrationService service, UserProfile profile, CancellationToken cancellationToken)
    {
        var evaluator = http.RequestServices.GetRequiredService<ICapabilityEvaluator>();
        var includeSensitive = evaluator.Evaluate(http.User, Capabilities.UsersView, IncidentScope.None).Granted
            || evaluator.Evaluate(http.User, Capabilities.C2View, IncidentScope.None).Granted
            || ActorIdentity.Of(http.User) == profile.UserId.ToString("D");
        return Results.Ok(UserMapper.ToUser(profile, await service.GetCatalogAsync(cancellationToken), includeSensitive));
    }

    private static bool TryUserId(HttpContext http, out Guid userId) => Guid.TryParse(http.Request.RouteValues["userId"]?.ToString(), out userId);

    /// <summary>The JSON body, or null when it is missing or malformed (the caller answers <c>request.schema-invalid</c>).</summary>
    internal static async Task<T?> ReadAsync<T>(HttpContext http, CancellationToken cancellationToken)
        where T : class
    {
        try
        {
            return await http.Request.ReadFromJsonAsync<T>(ContractJson.Options, cancellationToken);
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or BadHttpRequestException)
        {
            return null;
        }
    }
}
