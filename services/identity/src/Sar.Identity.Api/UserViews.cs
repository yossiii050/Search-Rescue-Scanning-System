using Sar.Authorization;
using Sar.Identity.Application;
using Sar.Identity.Domain;

namespace Sar.Identity.Api;

/// <summary>The API view of a user for a caller: sensitive tags only for holders of <c>users.view</c> or <c>c2.view</c>, or the user themselves (ICD-005 section 1.7, FR-1003).</summary>
internal static class UserViews
{
    public static bool MaySeeSensitive(HttpContext http, Guid userId)
    {
        var evaluator = http.RequestServices.GetRequiredService<ICapabilityEvaluator>();
        return evaluator.Evaluate(http.User, Capabilities.UsersView, IncidentScope.None).Granted
            || evaluator.Evaluate(http.User, Capabilities.C2View, IncidentScope.None).Granted
            || ActorIdentity.Of(http.User) == userId.ToString("D");
    }

    public static async Task<IResult> ToResultAsync(HttpContext http, UserAdministrationService service, UserProfile profile, CancellationToken cancellationToken) =>
        Results.Ok(UserMapper.ToUser(profile, await service.GetCatalogAsync(cancellationToken), MaySeeSensitive(http, profile.UserId)));
}
