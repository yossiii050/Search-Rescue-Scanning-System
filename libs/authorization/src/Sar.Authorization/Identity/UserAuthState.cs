namespace Sar.Authorization.Identity;

/// <summary>Status codes of a user (ICD-005 section 2.2).</summary>
public static class UserStatus
{
    public const string Active = "active";
    public const string Blocked = "blocked";
}

/// <summary>Trust levels derived from qualifications (FR-111). The codes are also the names of the trust-level bundles.</summary>
public static class TrustLevels
{
    public const string Casual = "casual";
    public const string Trained = "trained";
    public const string TlQualified = "tl-qualified";

    /// <summary>Casual when neither tag is held, Trained with the Trained tag, TL-qualified with the TL-qualified tag (which implies Trained, FR-111 AC 3).</summary>
    public static string Derive(IEnumerable<string> qualificationCodes)
    {
        ArgumentNullException.ThrowIfNull(qualificationCodes);
        var codes = qualificationCodes.ToHashSet(StringComparer.Ordinal);
        if (codes.Contains(TlQualified))
        {
            return TlQualified;
        }

        return codes.Contains(Trained) ? Trained : Casual;
    }

    /// <summary>The bundle of a trust level: TL-qualified holds the Trained bundle (Appendix A legend).</summary>
    public static string BundleOf(string trustLevel) => trustLevel == TlQualified ? Trained : trustLevel;
}

/// <summary>
/// The full current authorization state of a user as published by <c>identity</c> (ICD-005 section 2.2). A consumer keeps the highest
/// <see cref="Version"/> per user. The trust level is always derived here from the qualification codes (FR-111), not taken from the event.
/// </summary>
public sealed record UserAuthState(
    Guid UserId,
    long Version,
    string Status,
    IReadOnlyList<string> GlobalRoles,
    IReadOnlyList<string> QualificationCodes,
    string DisplayName)
{
    /// <summary>Anything but <c>active</c> is blocked: an unexpected status fails closed.</summary>
    public bool IsBlocked => Status != UserStatus.Active;

    public string TrustLevel => TrustLevels.Derive(QualificationCodes);
}
