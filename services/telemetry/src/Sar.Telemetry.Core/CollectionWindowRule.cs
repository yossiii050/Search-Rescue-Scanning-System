using Sar.Contracts;

namespace Sar.Telemetry.Core;

/// <summary>
/// The collection-window rule of ICD-004 section 2.3 (FR-515, FR-516): a report is inside the window when its device time falls in some
/// <c>[from, to)</c> of the participation's collection windows (an open window has no <c>to</c>) and is not after <c>endedAt</c>.
/// </summary>
public static class CollectionWindowRule
{
    public static bool IsAccepted(IReadOnlyList<CollectionWindow> windows, DateTimeOffset? endedAt, DateTimeOffset deviceTime)
    {
        ArgumentNullException.ThrowIfNull(windows);

        if (endedAt is { } ended && deviceTime > ended)
        {
            return false; // FR-516 AC 1: after the end
        }

        foreach (var window in windows)
        {
            if (deviceTime >= window.From && (window.To is not { } to || deviceTime < to))
            {
                return true;
            }
        }

        return false; // FR-515 AC 1: not collecting
    }
}
