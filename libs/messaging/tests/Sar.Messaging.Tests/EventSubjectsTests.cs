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
        Assert.Equal(["TELEMETRY", "COVERAGE", "OPERATIONS", "IDENTITY", "SUBJECT_VAULT", "IDENTITY_CONTACT"], StreamDefinition.Known.Select(s => s.Name));
        Assert.Equal(TimeSpan.FromDays(30), StreamDefinition.Operations.MaxAge);
        Assert.Equal("sar.telemetry.>", StreamDefinition.Telemetry.Subjects);
    }

    [Fact]
    public void Identity_stream_has_no_max_age_and_keeps_one_message_per_subject()
    {
        var stream = StreamDefinition.Identity;

        Assert.Equal("IDENTITY", stream.Name);
        Assert.Equal("sar.identity.>", stream.Subjects);
        Assert.Equal(TimeSpan.Zero, stream.MaxAge);
        Assert.Equal(1, stream.MaxMessagesPerSubject);
        Assert.Equal(0, StreamDefinition.Operations.MaxMessagesPerSubject);
    }

    private static EventEnvelope IdentityEvent(string type, object data) => new()
    {
        Id = Guid.NewGuid(),
        Type = type,
        Source = "identity",
        Time = DateTimeOffset.UtcNow,
        Data = JsonSerializer.SerializeToElement(data),
    };

    [Theory]
    [InlineData("sar.identity.user-provisioned.v1")]
    [InlineData("sar.identity.user-roles-changed.v1")]
    [InlineData("sar.identity.user-qualifications-changed.v1")]
    [InlineData("sar.identity.user-blocked.v1")]
    [InlineData("sar.identity.user-unblocked.v1")]
    [InlineData("sar.identity.user-profile-changed.v1")]
    public void Every_identity_user_event_goes_to_the_subject_of_its_user(string type)
    {
        var user = Guid.Parse("7f3a1c0e-2b54-4d8a-9c61-0e5d2a7b8c90");

        Assert.Equal($"sar.identity.user.{user:D}", EventSubjects.For(IdentityEvent(type, new { userId = user })));
    }

    [Fact]
    public void The_catalog_event_goes_to_the_catalog_subject() =>
        Assert.Equal("sar.identity.catalog", EventSubjects.For(IdentityEvent("sar.identity.qualification-catalog-changed.v1", new { version = 1 })));

    [Fact]
    public void An_identity_user_event_without_a_user_is_rejected() =>
        Assert.Throws<ArgumentException>(() => EventSubjects.For(IdentityEvent("sar.identity.user-blocked.v1", new { })));

    [Fact]
    public void An_event_of_another_domain_without_an_incident_is_rejected() =>
        Assert.Throws<ArgumentException>(() => EventSubjects.For(Event("sar.telemetry.reports-accepted.v1", Guid.Empty)));

    [Fact]
    public void An_identity_envelope_has_no_incidentid_on_the_wire()
    {
        var json = JsonSerializer.Serialize(IdentityEvent("sar.identity.user-blocked.v1", new { userId = Guid.NewGuid() }), EventEnvelope.Json);

        Assert.DoesNotContain("incidentid", json, StringComparison.Ordinal);
    }
}
