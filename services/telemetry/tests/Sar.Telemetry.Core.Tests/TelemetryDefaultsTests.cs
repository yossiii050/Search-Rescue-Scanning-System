namespace Sar.Telemetry.Core.Tests;

/// <summary>NFR-402 defaults of the per-incident telemetry settings.</summary>
public sealed class TelemetryDefaultsTests
{
    [Fact]
    public void Defaults_follow_nfr_402_t1_is_three_upload_intervals_and_t2_is_ten_minutes()
    {
        var settings = new TelemetryDefaultsOptions().ToSettings();

        Assert.Equal(5, settings.UploadIntervalSec);
        Assert.Equal(15, settings.NoCommsAfterSec);
        Assert.Equal(600, settings.LostContactAfterSec);
        Assert.Equal(20, settings.LowAccuracyThresholdM);
        Assert.Equal(2, settings.SamplingIntervalSec);
        Assert.Equal(20, settings.LowBatteryPct);
        Assert.Equal(10, settings.CriticalBatteryPct);
    }

    [Fact]
    public void T1_is_derived_from_the_upload_interval()
    {
        var settings = new TelemetryDefaultsOptions { UploadIntervalSec = 10, NoCommsUploadMultiple = 4 }.ToSettings();

        Assert.Equal(40, settings.NoCommsAfterSec);
    }
}
