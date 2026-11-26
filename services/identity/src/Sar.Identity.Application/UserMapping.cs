using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using Sar.Authorization;
using Sar.Authorization.Identity;
using Sar.Contracts;
using Sar.Identity.Domain;

using AuthorizationGrant = Sar.Authorization.CapabilityGrant;
using ContractGrant = Sar.Contracts.CapabilityGrant;

namespace Sar.Identity.Application;

/// <summary>Maps a profile to the API model <c>User</c> and computes the effective capabilities of <c>GET /v1/me</c> (ICD-005 sections 1.2, 1.3).</summary>
public sealed class UserMapper(IOptions<AuthorizationOptions> authorization)
{
    private readonly AuthorizationOptions _authorization = authorization.Value;

    public static User ToUser(UserProfile profile)
    {
        ArgumentNullException.ThrowIfNull(profile);
        return new User
        {
            UserId = profile.UserId,
            DisplayName = profile.DisplayName,
            Phone = profile.Phone,
            Status = profile.Status,
            GlobalRoles = profile.RoleCodes,
            Qualifications = [.. profile.QualificationCodes.Select(code => new QualificationRef { Code = code, Sensitive = false })],
            TrustLevel = TrustLevels.Derive(profile.QualificationCodes),
            Version = profile.Version,
            CreatedAt = profile.CreatedAt,
            UpdatedAt = profile.UpdatedAt,
        };
    }

    /// <summary>The own profile with the effective capabilities for UI gating only (ADR-0013 rule 5).</summary>
    public Me ToMe(UserProfile profile)
    {
        var grants = EffectiveCapabilities(profile);
        return new Me
        {
            User = ToUser(profile),
            Capabilities = grants,
            CapabilitiesVersion = VersionOf(profile.Status, grants),
        };
    }

    /// <summary>
    /// The union of the bundles of the user's global roles and trust level (FR-107). A blocked user has none. One grant per capability, with the
    /// widest scope: an unrestricted grant wins over an Exercise-only one, which wins over own-team.
    /// </summary>
    public IReadOnlyList<ContractGrant> EffectiveCapabilities(UserProfile profile)
    {
        ArgumentNullException.ThrowIfNull(profile);
        if (profile.IsBlocked)
        {
            return [];
        }

        var bundles = profile.RoleCodes.Append(TrustLevels.BundleOf(TrustLevels.Derive(profile.QualificationCodes)));
        var widest = new Dictionary<string, CapabilityScope>(StringComparer.Ordinal);
        foreach (var grant in bundles.SelectMany(b => _authorization.Bundles.TryGetValue(b, out var g) ? g : []))
        {
            widest[grant.Capability] = widest.TryGetValue(grant.Capability, out var current) && Rank(current) <= Rank(grant.Scope) ? current : grant.Scope;
        }

        return [.. widest.OrderBy(g => g.Key, StringComparer.Ordinal).Select(g => new ContractGrant { Capability = g.Key, Scope = ScopeCode(g.Value) })];
    }

    private static int Rank(CapabilityScope scope) => scope switch
    {
        CapabilityScope.Unrestricted => 0,
        CapabilityScope.Exercise => 1,
        _ => 2,
    };

    private static string ScopeCode(CapabilityScope scope) => scope switch
    {
        CapabilityScope.Unrestricted => "all",
        CapabilityScope.Exercise => "exercise-only",
        _ => "own-team",
    };

    /// <summary>Opaque; changes whenever the capabilities or the status change, so a client compares it between polls.</summary>
    private static string VersionOf(string status, IReadOnlyList<ContractGrant> grants)
    {
        var text = status + "\n" + string.Join('\n', grants.Select(g => $"{g.Capability}:{g.Scope}"));
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)))[..16];
    }
}
