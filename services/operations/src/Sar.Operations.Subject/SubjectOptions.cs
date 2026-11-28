using System.ComponentModel.DataAnnotations;

namespace Sar.Operations.Subject;

/// <summary>
/// Configuration section <c>Sar:Operations:Subject</c>. The field-to-tier mapping is configuration (FR-1001 AC 2, ADR-0022 rule 10): changing it
/// needs no code change. A field absent from the map takes the default tier of its field.
/// </summary>
public sealed class SubjectOptions
{
    public const string Section = "Sar:Operations:Subject";

    public const string Basic = "basic";
    public const string Extended = "extended";

    /// <summary>Subjects per incident (FR-208 AC 3 requires at least 5).</summary>
    [Range(5, 1000)]
    public int MaxSubjectsPerIncident { get; set; } = 20;

    /// <summary>Longest side of a stored photo in pixels (ADR-0022 rule 12).</summary>
    [Range(64, 8192)]
    public int MaxPhotoPixels { get; set; } = 1024;

    /// <summary>Tier of each optional field: <c>basic</c> or <c>extended</c> (initial mapping of FR-1001; <c>displayLabel</c> and <c>hasPhoto</c> are always basic).</summary>
    public Dictionary<string, string> FieldTiers { get; set; } = new(StringComparer.Ordinal)
    {
        ["firstName"] = Basic,
        ["lastName"] = Extended,
        ["age"] = Basic,
        ["description"] = Basic,
        ["clothing"] = Extended,
        ["equipment"] = Extended,
        ["circumstances"] = Extended,
    };

    internal bool Visible(string field, bool extended) =>
        !FieldTiers.TryGetValue(field, out var tier) || string.Equals(tier, Basic, StringComparison.Ordinal) || extended;
}
