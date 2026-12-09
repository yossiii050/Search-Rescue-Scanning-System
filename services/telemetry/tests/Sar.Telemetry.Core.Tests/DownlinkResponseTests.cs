using System.Text.Json;
using Sar.Contracts;

namespace Sar.Telemetry.Core.Tests;

/// <summary>The collection <c>config</c> of the downlink (ICD-001 section 4.1, NFR-402; OQ-155).</summary>
public sealed class DownlinkResponseTests
{
    private static readonly IncidentTelemetrySettings Defaults = new TelemetryDefaultsOptions().ToSettings();

    private static ParticipationReadModel Participation(Guid incident, string state = "scanning") =>
        new(Guid.NewGuid(), incident, IsSimulated: false, UserId: Guid.NewGuid(), state, [], EndedAt: null, Version: 1);

    [Fact]
    public void Config_carries_the_field_settings_of_the_incident_and_its_version()
    {
        var incidentId = Guid.NewGuid();
        var settings = new IncidentTelemetrySettings
        {
            SamplingIntervalSec = 3,
            UploadIntervalSec = 7,
            NoCommsAfterSec = 21,
            LostContactAfterSec = 900,
            LowAccuracyThresholdM = 25,
            LowBatteryPct = 30,
            CriticalBatteryPct = 12,
        };
        var incident = new IncidentReadModel(incidentId, "real", "open", settings, ClosedAt: null, Version: 4);

        var downlink = DownlinkResponse.Create(Participation(incidentId), incident, Defaults, []);

        Assert.Equal(4, downlink.ConfigVersion);
        Assert.Equal(
            new DownlinkConfig { SamplingIntervalSec = 3, UploadIntervalSec = 7, LowAccuracyThresholdM = 25, LowBatteryPct = 30, CriticalBatteryPct = 12 },
            downlink.Config);
    }

    [Fact]
    public void Config_falls_back_to_the_configured_defaults_while_the_incident_is_unknown()
    {
        var defaults = new TelemetryDefaultsOptions { SamplingIntervalSec = 4, UploadIntervalSec = 10 }.ToSettings();

        var downlink = DownlinkResponse.Create(Participation(Guid.NewGuid()), incident: null, defaults, []);

        Assert.Equal(0, downlink.ConfigVersion);
        Assert.Equal(
            new DownlinkConfig { SamplingIntervalSec = 4, UploadIntervalSec = 10, LowAccuracyThresholdM = 20, LowBatteryPct = 20, CriticalBatteryPct = 10 },
            downlink.Config);
    }

    // The field app uses a config only when every field is present (ICD-001 section 5); it is sent in every response, whatever the mode.
    [Theory]
    [InlineData("scanning")]
    [InlineData("paused")]
    public void Config_is_complete_in_every_response(string state)
    {
        var downlink = DownlinkResponse.Create(Participation(Guid.NewGuid(), state), incident: null, Defaults, []);

        var config = JsonSerializer.SerializeToElement(downlink, ContractJson.Options).GetProperty("config");
        string[] expected = ["samplingIntervalSec", "uploadIntervalSec", "lowAccuracyThresholdM", "lowBatteryPct", "criticalBatteryPct"];
        Assert.Equal(expected.Order(), config.EnumerateObject().Select(p => p.Name).Order());
        Assert.All(expected, key => Assert.Equal(JsonValueKind.Number, config.GetProperty(key).ValueKind));
    }
}
