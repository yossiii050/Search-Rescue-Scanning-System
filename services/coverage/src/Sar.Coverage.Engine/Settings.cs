namespace Sar.Coverage.Engine;

/// <summary>Coverage thresholds and sweep width in effect (ICD-004 section 1.6; NFR-402, FR-612).</summary>
public sealed record CoverageParameters(
    double SweepWidthM,
    double RejectionAccuracyM,
    double OnFootSpeedThresholdKmh,
    double MaxPlausibleSpeedKmh,
    double GapTimeSec,
    double GapDistanceM)
{
    internal double MaxPlausibleSpeedMps => MaxPlausibleSpeedKmh / 3.6;

    internal double OnFootSpeedMps => OnFootSpeedThresholdKmh / 3.6;
}

/// <summary>One version of the coverage settings (ICD-004 section 2.2 <c>CoverageSettingsEntry</c>).</summary>
public sealed record CoverageSettingsEntry(DateTimeOffset EffectiveFrom, CoverageParameters Parameters);

/// <summary>
/// The incident's coverage settings history. The entry in effect at a time is the latest one with
/// <c>EffectiveFrom</c> at or before it; a time before the first entry uses the first entry (FR-612 AC 1).
/// </summary>
public sealed class CoverageSettingsHistory
{
    private readonly CoverageSettingsEntry[] _entries;

    public CoverageSettingsHistory(IEnumerable<CoverageSettingsEntry> entries)
    {
        ArgumentNullException.ThrowIfNull(entries);
        _entries = [.. entries.OrderBy(e => e.EffectiveFrom)];
        if (_entries.Length == 0)
        {
            throw new ArgumentException("The settings history needs at least one entry.", nameof(entries));
        }
    }

    public IReadOnlyList<CoverageSettingsEntry> Entries => _entries;

    public CoverageParameters At(DateTimeOffset time)
    {
        var result = _entries[0].Parameters;
        foreach (var entry in _entries)
        {
            if (entry.EffectiveFrom > time)
            {
                break;
            }

            result = entry.Parameters;
        }

        return result;
    }
}

/// <summary>A period in which location collection counts as coverage (FR-515, ICD-004 section 2.3). An open window has no end.</summary>
public sealed record CollectionWindow(DateTimeOffset From, DateTimeOffset? To)
{
    /// <summary>True when <paramref name="time"/> is in <c>[From, To)</c>.</summary>
    public bool Contains(DateTimeOffset time) => time >= From && (To is null || time < To);
}
