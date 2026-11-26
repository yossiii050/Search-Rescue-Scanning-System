using System.Text.RegularExpressions;

namespace Sar.Identity.Domain;

/// <summary>Validation of the profile fields that registration collects (FR-101, ICD-005 section 1.2).</summary>
public static partial class ProfileRules
{
    public const int DisplayNameMaxLength = 80;

    [GeneratedRegex(@"^\+[1-9][0-9]{6,14}$", RegexOptions.CultureInvariant)]
    private static partial Regex E164();

    public static bool IsValidDisplayName(string? value) =>
        !string.IsNullOrWhiteSpace(value) && value.Length <= DisplayNameMaxLength;

    /// <summary>E.164: a plus sign, then 7 to 15 digits, the first not zero.</summary>
    public static bool IsValidPhone(string? value) => value is not null && E164().IsMatch(value);
}
