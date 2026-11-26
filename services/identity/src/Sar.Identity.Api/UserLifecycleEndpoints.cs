using System.Globalization;
using System.Text.Json;
using Sar.Authorization;
using Sar.Contracts;
using Sar.Identity.Application;
using Sar.Identity.Domain;

namespace Sar.Identity.Api;

/// <summary>The administration view and block, unblock, and credential reset (ICD-005 section 1.1, FR-113, FR-114, FR-117).</summary>
internal static class UserLifecycleEndpoints
{
    public static IEndpointRouteBuilder MapUserLifecycleEndpoints(this IEndpointRouteBuilder routes)
    {
        routes.MapGet("/v1/users", SearchAsync).RequireCapability(Capabilities.UsersView);
        routes.MapGet("/v1/users/{userId:guid}", GetAsync).RequireCapability(Capabilities.UsersView);
        routes.MapPost("/v1/users/{userId:guid}/block", BlockAsync).RequireCapability(Capabilities.UsersBlock);
        routes.MapPost("/v1/users/{userId:guid}/unblock", UnblockAsync).RequireCapability(Capabilities.UsersBlock);
        routes.MapPost("/v1/users/{userId:guid}/credential-reset", ResetAsync).RequireCapability(Capabilities.UsersCredentialsReset);
        return routes;
    }

    private static async Task<IResult> SearchAsync(HttpContext http, IAdministrationQueries queries, UserAdministrationService service, CancellationToken cancellationToken)
    {
        var request = http.Request.Query;
        var status = request["status"].FirstOrDefault();
        if (!TryLimit(request["limit"].FirstOrDefault(), out var limit) || (status is not null && status is not (UserStatuses.Active or UserStatuses.Blocked)))
        {
            return IdentityProblems.SchemaInvalid();
        }

        Page<UserProfile> page;
        try
        {
            page = await queries.SearchUsersAsync(request["query"].FirstOrDefault(), status, request["cursor"].FirstOrDefault(), limit, cancellationToken);
        }
        catch (InvalidCursorException)
        {
            return IdentityProblems.SchemaInvalid();
        }

        var catalog = await service.GetCatalogAsync(cancellationToken);
        return Results.Ok(new UserPage
        {
            Items = [.. page.Items.Select(p => UserMapper.ToUser(p, catalog, UserViews.MaySeeSensitive(http, p.UserId)))],
            NextCursor = page.NextCursor,
        });
    }

    private static async Task<IResult> GetAsync(HttpContext http, Guid userId, IProfileStore profiles, UserAdministrationService service, CancellationToken cancellationToken)
    {
        var profile = await profiles.FindAsync(userId, cancellationToken);
        return profile is null ? IdentityProblems.Problem(StatusCodes.Status404NotFound, IdentityReasonCodes.UserNotFound) : await UserViews.ToResultAsync(http, service, profile, cancellationToken);
    }

    private static async Task<IResult> BlockAsync(HttpContext http, Guid userId, UserLifecycleService lifecycle, UserAdministrationService service, CancellationToken cancellationToken)
    {
        var body = await UserAdministrationEndpoints.ReadAsync<BlockRequest>(http, cancellationToken);
        return body is null
            ? IdentityProblems.SchemaInvalid()
            : await ResultAsync(http, service, await lifecycle.BlockAsync(userId, body.ExpectedVersion, ActorIdentity.Of(http.User)!, cancellationToken), cancellationToken);
    }

    private static async Task<IResult> UnblockAsync(HttpContext http, Guid userId, UserLifecycleService lifecycle, UserAdministrationService service, CancellationToken cancellationToken)
    {
        var body = await UserAdministrationEndpoints.ReadAsync<UnblockRequest>(http, cancellationToken);
        return body is null
            ? IdentityProblems.SchemaInvalid()
            : await ResultAsync(http, service, await lifecycle.UnblockAsync(userId, body.ExpectedVersion, ActorIdentity.Of(http.User)!, cancellationToken), cancellationToken);
    }

    private static async Task<IResult> ResetAsync(HttpContext http, Guid userId, UserLifecycleService lifecycle, CancellationToken cancellationToken)
    {
        var body = await UserAdministrationEndpoints.ReadAsync<CredentialResetRequest>(http, cancellationToken);
        if (body is null || string.IsNullOrEmpty(body.TemporaryPassword))
        {
            return IdentityProblems.SchemaInvalid();
        }

        var result = await lifecycle.ResetCredentialsAsync(userId, body.TemporaryPassword, body.ExpectedVersion, ActorIdentity.Of(http.User)!, cancellationToken);
        return IdentityProblems.For(result.Status, result.Conflict, result.Value, "temporaryPassword") ?? Results.NoContent();
    }

    private static async Task<IResult> ResultAsync(HttpContext http, UserAdministrationService service, ChangeResult result, CancellationToken cancellationToken) =>
        IdentityProblems.For(result.Status, result.Conflict, result.Value, "userId") ?? await UserViews.ToResultAsync(http, service, result.Profile!, cancellationToken);

    internal static bool TryLimit(string? text, out int limit)
    {
        limit = 50;
        return text is null || (int.TryParse(text, CultureInfo.InvariantCulture, out limit) && limit is >= 1 and <= 200);
    }
}
