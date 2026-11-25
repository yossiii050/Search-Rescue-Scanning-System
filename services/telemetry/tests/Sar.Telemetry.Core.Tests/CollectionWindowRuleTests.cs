using Sar.Contracts;

namespace Sar.Telemetry.Core.Tests;

/// <summary>The collection-window rule of ICD-004 section 2.3 (FR-515, FR-516).</summary>
public sealed class CollectionWindowRuleTests
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 25, 8, 0, 0, TimeSpan.Zero);

    private static CollectionWindow Window(int fromSec, int? toSec = null) =>
        new() { From = T0.AddSeconds(fromSec), To = toSec is { } t ? T0.AddSeconds(t) : null };

    [Theory]
    [InlineData(10, true)] // inside the first window
    [InlineData(0, true)] // the start is inclusive
    [InlineData(59, true)]
    [InlineData(60, false)] // the end is exclusive
    [InlineData(-1, false)] // before the first window
    [InlineData(65, false)] // between windows (paused or joined, FR-515 AC 1)
    [InlineData(120, true)] // second window
    [InlineData(500, true)] // the second window is open
    public void Report_is_accepted_only_inside_a_collection_window(int deviceSec, bool expected)
    {
        var windows = new[] { Window(0, 60), Window(100) };

        Assert.Equal(expected, CollectionWindowRule.IsAccepted(windows, endedAt: null, T0.AddSeconds(deviceSec)));
    }

    [Fact]
    public void No_window_means_no_collection()
    {
        Assert.False(CollectionWindowRule.IsAccepted([], null, T0));
    }

    [Theory]
    [InlineData(150, true)] // a buffered report before the end is accepted (FR-516 AC 2)
    [InlineData(199, true)]
    [InlineData(200, false)] // the window end is exclusive, and a check-out closes the window at the end time
    [InlineData(201, false)] // after the end (FR-516 AC 1)
    public void Report_after_the_end_of_the_participation_is_rejected(int deviceSec, bool expected)
    {
        var windows = new[] { Window(100, 200) };
        var ended = T0.AddSeconds(200);

        Assert.Equal(expected, CollectionWindowRule.IsAccepted(windows, ended, T0.AddSeconds(deviceSec)));
    }

    [Fact]
    public void Open_window_with_an_end_time_accepts_up_to_the_end_only()
    {
        var windows = new[] { Window(100) }; // not yet closed in the read model
        var ended = T0.AddSeconds(130);

        Assert.True(CollectionWindowRule.IsAccepted(windows, ended, T0.AddSeconds(130)));
        Assert.False(CollectionWindowRule.IsAccepted(windows, ended, T0.AddSeconds(131)));
    }

    [Fact]
    public void Time_zone_of_the_device_time_does_not_matter()
    {
        var windows = new[] { Window(0, 60) };

        Assert.True(CollectionWindowRule.IsAccepted(windows, null, T0.AddSeconds(30).ToOffset(TimeSpan.FromHours(5))));
    }
}
