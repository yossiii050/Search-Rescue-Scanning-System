using System.Text.RegularExpressions;

namespace Sar.Identity.Domain;

/// <summary>A tag of the qualification catalog (FR-109). A sensitive tag is visible to few people (FR-1003).</summary>
public sealed record QualificationTag(string Code, bool Sensitive);

/// <summary>The open catalog of qualification tags with its version (ICD-005 section 2.3).</summary>
public sealed record QualificationCatalog(long Version, IReadOnlyList<QualificationTag> Tags)
{
    /// <summary>Tags by code, for deciding which codes of a person are sensitive. A code that is not in the catalog counts as sensitive (fail closed).</summary>
    public IReadOnlyDictionary<string, bool> SensitiveByCode => Tags.ToDictionary(t => t.Code, t => t.Sensitive, StringComparer.Ordinal);
}

/// <summary>Validation of tag codes: kebab-case, like every open catalog (conventions: open catalogs are string codes).</summary>
public static partial class TagRules
{
    [GeneratedRegex(@"^[a-z][a-z0-9]*(-[a-z0-9]+)*$", RegexOptions.CultureInvariant)]
    private static partial Regex Kebab();

    public static bool IsValidCode(string? code) => code is { Length: >= 1 and <= 64 } && Kebab().IsMatch(code);
}
