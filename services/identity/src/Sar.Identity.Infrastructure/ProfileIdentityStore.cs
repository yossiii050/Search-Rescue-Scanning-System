using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Sar.Authorization.Identity;

namespace Sar.Identity.Infrastructure;

/// <summary>
/// The identity read model of <c>identity</c> itself (ICD-005 section 3): <c>identity</c> is the source of truth, so the authorization
/// library reads the profiles directly and never needs the <c>IDENTITY</c> stream for them. Events are never applied here.
/// </summary>
internal sealed class ProfileIdentityStore(IServiceScopeFactory scopes) : IIdentityStore
{
    public async ValueTask<UserAuthState?> GetAsync(Guid userId, CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<IdentityDbContext>();
        var row = await db.Users.AsNoTracking().SingleOrDefaultAsync(u => u.UserId == userId, cancellationToken).ConfigureAwait(false);
        return row is null ? null : new UserAuthState(row.UserId, row.Version, row.Status, row.RoleCodes, row.QualificationCodes, row.DisplayName);
    }

    public ValueTask<bool> ApplyAsync(UserAuthState state, CancellationToken cancellationToken) => ValueTask.FromResult(false);
}
