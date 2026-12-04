using Sar.Contracts;

namespace Sar.Telemetry.Core.Tests;

/// <summary>FR-511 and FR-507 rules.</summary>
public sealed class CommStatusRuleTests
{
    private static readonly DateTimeOffset T0 = new(2026, 11, 25, 8, 0, 0, TimeSpan.Zero);
    private static readonly IncidentTelemetrySettings Settings = new TelemetryDefaultsOptions().ToSettings(); // T1 15 s, T2 600 s

    [Theory]
    [InlineData(0, "ok")]
    [InlineData(15, "ok")] // exactly T1 is not yet "more than" T1
    [InlineData(15.001, "no-comms")]
    [InlineData(300, "no-comms")]
    [InlineData(600, "no-comms")]
    [InlineData(600.001, "lost-contact")]
    [InlineData(86_400, "lost-contact")]
    public void Status_follows_the_silence_since_the_latest_data(double silenceSec, string expected) =>
        Assert.Equal(expected, CommStatusRule.Classify(T0.AddSeconds(silenceSec), T0, Settings));

    [Theory]
    [InlineData(10, "ok")]
    [InlineData(16, "no-comms")]
    [InlineData(600, "no-comms")]
    [InlineData(601, "probably-battery-depleted")]
    public void Silence_after_a_battery_critical_event_is_probably_battery_depleted_instead_of_lost_contact(double silenceSec, string expected) =>
        Assert.Equal(expected, CommStatusRule.Classify(T0.AddSeconds(silenceSec), T0, Settings, batteryCritical: true));

    [Fact]
    public void Thresholds_come_from_the_incident_settings()
    {
        var custom = new TelemetryDefaultsOptions { UploadIntervalSec = 10, NoCommsUploadMultiple = 2, LostContactAfterSec = 100 }.ToSettings(); // T1 20 s, T2 100 s

        Assert.Equal("ok", CommStatusRule.Classify(T0.AddSeconds(20), T0, custom));
        Assert.Equal("no-comms", CommStatusRule.Classify(T0.AddSeconds(21), T0, custom));
        Assert.Equal("lost-contact", CommStatusRule.Classify(T0.AddSeconds(101), T0, custom));
    }

    [Fact]
    public void Newer_data_is_always_ok()
    {
        Assert.Equal("ok", CommStatusRule.Classify(T0.AddSeconds(700), T0.AddSeconds(699), Settings));
    }

    [Theory]
    [InlineData(0, false)]
    [InlineData(60, false)] // the threshold itself is not above the threshold
    [InlineData(61, true)]
    [InlineData(-61, true)] // a device clock ahead of the server is skewed as well
    [InlineData(-30, false)]
    public void Skew_is_flagged_only_above_the_threshold(double deviceBehindSec, bool expected)
    {
        var received = T0;
        var sent = T0.AddSeconds(-deviceBehindSec);

        Assert.Equal(expected, ClockSkewRule.Exceeds(sent, received, TimeSpan.FromSeconds(60)));
        Assert.Equal(Math.Abs(deviceBehindSec), ClockSkewRule.SkewSeconds(sent, received), 6);
    }
}
