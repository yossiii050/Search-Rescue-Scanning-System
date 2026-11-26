using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Authorization.Identity;
using Sar.Identity.Domain;

namespace Sar.Identity.Application;

/// <summary>Configuration section <c>Sar:Identity</c>: the role codes an administrator may assign (FR-106 AC 1). Role codes are data (ADR-0013).</summary>
public sealed class RolesOptions
{
    public const string Section = "Sar:Identity";

    public string[] AssignableRoles { get; set; } = [];
}

/// <summary>Role and qualification administration (FR-108 to FR-111).</summary>
public sealed class UserAdministrationService(
    IAdministrationStore store,
    IProfileStore profiles,
    ITeamLeaderAppointments appointments,
    IOptions<RolesOptions> roles,
    IOptions<AuthorizationOptions> authorization)
{
    /// <summary>Roles whose bundle grants <c>users.roles.manage</c> without a scope: losing the last of them would lock everyone out of role administration.</summary>
    internal IReadOnlyCollection<string> AdministratorRoles => [.. roles.Value.AssignableRoles.Where(r =>
        authorization.Value.Bundles.TryGetValue(r, out var grants)
        && grants.Any(g => g.Capability == Capabilities.UsersRolesManage && g.Scope == CapabilityScope.Unrestricted))];

    public async Task<ChangeResult> ReplaceRolesAsync(Guid userId, IReadOnlyList<string> requested, long expectedVersion, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(requested);
        if (expectedVersion < 1 || requested.Any(string.IsNullOrWhiteSpace))
        {
            return ChangeResult.Of(ChangeStatus.InvalidRequest);
        }

        var unknown = requested.FirstOrDefault(r => !roles.Value.AssignableRoles.Contains(r, StringComparer.Ordinal));
        if (unknown is not null)
        {
            return new ChangeResult(ChangeStatus.UnknownRole, Value: unknown);
        }

        return await store.ReplaceRolesAsync(userId, requested, expectedVersion, actor, AdministratorRoles, cancellationToken).ConfigureAwait(false);
    }

    public async Task<ChangeResult> ReplaceQualificationsAsync(Guid userId, IReadOnlyList<string> codes, long expectedVersion, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(codes);
        if (expectedVersion < 1 || codes.Any(c => !TagRules.IsValidCode(c)))
        {
            return ChangeResult.Of(ChangeStatus.InvalidRequest);
        }

        var current = await profiles.FindAsync(userId, cancellationToken).ConfigureAwait(false);
        var revokedWhileAppointed = current is not null
            && current.Version == expectedVersion
            && current.QualificationCodes.Contains(TrustLevels.TlQualified, StringComparer.Ordinal)
            && !codes.Contains(TrustLevels.TlQualified, StringComparer.Ordinal)
            && await appointments.IsAppointedAsync(userId, cancellationToken).ConfigureAwait(false);
        return await store.ReplaceQualificationsAsync(userId, codes, expectedVersion, actor, revokedWhileAppointed, cancellationToken).ConfigureAwait(false);
    }

    public Task<QualificationCatalog> GetCatalogAsync(CancellationToken cancellationToken) => store.GetCatalogAsync(cancellationToken);

    public Task<CatalogChangeResult> AddTagAsync(string code, bool sensitive, string actor, CancellationToken cancellationToken) =>
        TagRules.IsValidCode(code)
            ? store.AddTagAsync(new QualificationTag(code, sensitive), actor, cancellationToken)
            : Task.FromResult(new CatalogChangeResult(ChangeStatus.InvalidRequest));
}
