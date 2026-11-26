namespace Sar.Authorization;

/// <summary>
/// Configuration section <c>Sar:Authorization</c>. <c>Bundles</c> maps a bundle name (a role or trust-level bundle,
/// FR-106) to its grants; the defaults of Appendix A for the Sprint 2 subset ship with the library and the
/// configuration adds or replaces bundles. Bundle names are data, never referenced in code.
/// </summary>
public sealed class AuthorizationOptions
{
    public const string Section = "Sar:Authorization";

    public Dictionary<string, List<CapabilityGrant>> Bundles { get; set; } = new(StringComparer.Ordinal);

    /// <summary>
    /// Service clients that use client credentials (ICD-005 section 3 rule 5) by Keycloak client id: the bundles each one holds. They
    /// get their capabilities from configuration, never from the identity read model.
    /// </summary>
    public Dictionary<string, List<string>> ServiceClients { get; set; } = new(StringComparer.Ordinal);
}
