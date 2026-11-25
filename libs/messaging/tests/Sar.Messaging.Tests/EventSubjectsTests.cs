using System.Text.Json;

namespace Sar.Messaging.Tests;

public sealed class EventSubjectsTests
{
    private static EventEnvelope Event(string type, Guid incident) => new()
    {
        Id = Guid.NewGuid(),
        Type = type,
        Source = "tests",
        Time = DateTimeOffset.UtcNow,
        IncidentId = incident,
        Data = JsonSerializer.SerializeToElement(new { }),
    };

    [Fact]
    public void Subject_drops_the_major_version_and_appends_the_incident()
    {
        var incident = Guid.Parse("0b8f4f0a-5f0e-4c2b-9d7e-1a2b3c4d5e01");

        Assert.Equal(
            "sar.telemetry.reports-accepted.0b8f4f0a-5f0e-4c2b-9d7e-1a2b3c4d5e01",
            EventSubjects.For(Event("sar.telemetry.reports-accepted.v1", incident)));
    }

    [Theory]
    [InlineData("telemetry.reports-accepted.v1")]
    [InlineData("sar.telemetry.reports-accepted")]
    [InlineData("sar.Telemetry.reports-accepted.v1")]
    [InlineData("sar.telemetry.reports.accepted.v1")]
    public void Malformed_event_type_is_rejected(string type) =>
        Assert.Throws<ArgumentException>(() => EventSubjects.For(Event(type, Guid.NewGuid())));

    [Fact]
    public void Known_streams_match_the_contracts()
    {
        Assert.Equal(["TELEMETRY", "COVERAGE", "OPERATIONS"], StreamDefinition.Known.Select(s => s.Name));
        Assert.Equal(TimeSpan.FromDays(30), StreamDefinition.Operations.MaxAge);
        Assert.Equal("sar.telemetry.>", StreamDefinition.Telemetry.Subjects);
    }
}
