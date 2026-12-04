using Microsoft.Extensions.Time.Testing;
using Sar.Contracts;

namespace Sar.Simulator.Core.Tests;

/// <summary>S7-10 (#321): the downlink inbox processes each message once by recipientSeq; the source builds priority events and reports a changed battery.</summary>
public sealed class FieldActionsCoreTests
{
    private static readonly Guid ParticipationId = Guid.Parse("7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a09");

    private static DownlinkFieldNotification Message(long seq, bool requiresAck = false) => new()
    {
        RecipientSeq = seq,
        MessageId = Guid.NewGuid(),
        CreatedAt = DateTimeOffset.UnixEpoch,
        RequiresAck = requiresAck,
        Payload = new FieldNotificationPayload { Code = "task.assigned", Refs = new FieldNotificationRefs() },
    };

    private static SimulatedLocationSource Source(double? battery = 80)
    {
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 12, 3, 8, 0, 0, TimeSpan.Zero));
        var area = new CircularSearchArea(new GeoPoint(31.0107, 34.9506), 250.0);
        return new SimulatedLocationSource(
            new SimulatedSourceOptions { ParticipationId = ParticipationId, SourceId = "sim-0009", BatteryPct = battery },
            new RandomWalkMovementModel(area, new SeededRandomSource(5)),
            new TelemetryClient(new HttpClient { BaseAddress = new Uri("http://telemetry.local/") }),
            new SeededRandomSource(6),
            clock);
    }

    [Fact]
    public void A_message_that_arrives_twice_by_two_channels_is_processed_once()
    {
        var inbox = new DownlinkInbox();
        var batch = new[] { Message(1), Message(2, requiresAck: true) };

        Assert.Equal(2, inbox.Accept(batch)); // piggybacked on a batch response
        Assert.Equal(0, inbox.Accept(batch)); // the same messages by pull or push

        var taken = inbox.Drain();
        Assert.Equal([1L, 2L], taken.Select(m => m.Info.RecipientSeq));
        Assert.True(taken[1].Info.RequiresAck);
        Assert.Empty(inbox.Drain());
        Assert.Equal(0, inbox.Accept(batch)); // acknowledged and processed: never again
    }

    [Fact]
    public void Through_seq_is_the_contiguous_prefix_and_a_gap_holds_it_back_until_it_is_filled()
    {
        var inbox = new DownlinkInbox();

        inbox.Accept([Message(1), Message(3)]);
        Assert.Equal(1, inbox.ThroughSeq);
        Assert.Equal([1L], inbox.Drain().Select(m => m.Info.RecipientSeq)); // 3 waits for 2 // 2 was not received: the acknowledgement must not claim 3 (ICD-004 section 2.13)

        inbox.Accept([Message(2)]);
        Assert.Equal(3, inbox.ThroughSeq);
        Assert.Equal([2L, 3L], inbox.Drain().Select(m => m.Info.RecipientSeq));
    }

    [Fact]
    public void A_message_of_an_unknown_kind_is_skipped_without_breaking_the_rest()
    {
        var inbox = new DownlinkInbox();

        Assert.Equal(1, inbox.Accept([new UnknownMessage(), Message(1)]));
        Assert.Equal(1, inbox.ThroughSeq);
    }

    [Fact]
    public void A_message_with_a_gap_before_it_is_held_back_and_released_in_order_once_the_gap_is_filled()
    {
        var inbox = new DownlinkInbox();

        inbox.Accept([Message(2)]); // pushed before 1
        Assert.Empty(inbox.Drain());
        Assert.True(inbox.HasGap);
        Assert.Equal(0, inbox.ThroughSeq);

        inbox.Accept([Message(1)]); // the pull fills the gap
        Assert.Equal([1L, 2L], inbox.Drain().Select(m => m.Info.RecipientSeq));
        Assert.False(inbox.HasGap);
        Assert.Equal(2, inbox.DrainedThroughSeq);
    }

    private sealed record UnknownMessage : DownlinkMessage;

    [Theory]
    [InlineData("sos")]
    [InlineData("subject-found")]
    [InlineData("critical-finding")]
    [InlineData("battery-critical")]
    public void A_priority_event_carries_the_participation_source_position_and_battery(string type)
    {
        var source = Source(battery: 18);
        var id = Guid.NewGuid();

        var built = source.BuildPriorityEvent(type, "note", null, id);
        var json = System.Text.Json.JsonSerializer.SerializeToElement(built, ContractJson.Options);

        Assert.Equal(type, json.GetProperty("type").GetString());
        Assert.Equal(id, json.GetProperty("eventId").GetGuid());
        Assert.Equal(ParticipationId, json.GetProperty("participationId").GetGuid());
        Assert.Equal("sim-0009", json.GetProperty("sourceId").GetString());
        Assert.Equal("simulator", json.GetProperty("sourceType").GetString());
        Assert.Equal(18, json.GetProperty("batteryPct").GetDouble());
        Assert.True(json.GetProperty("position").TryGetProperty("horizontalAccuracyM", out _));
    }

    [Fact]
    public void A_false_alarm_cancel_needs_the_event_it_cancels()
    {
        var source = Source();

        Assert.Throws<ArgumentException>(() => source.BuildPriorityEvent("false-alarm-cancel", null, null, Guid.NewGuid()));
        var cancelled = Guid.NewGuid();
        var json = System.Text.Json.JsonSerializer.SerializeToElement(source.BuildPriorityEvent("false-alarm-cancel", null, cancelled, Guid.NewGuid()), ContractJson.Options);
        Assert.Equal(cancelled, json.GetProperty("payload").GetProperty("cancelsEventId").GetGuid());
        Assert.Throws<ArgumentOutOfRangeException>(() => source.BuildPriorityEvent("teleport", null, null, Guid.NewGuid()));
    }

    [Fact]
    public void A_changed_battery_is_reported_by_the_next_sample_and_a_bad_level_is_refused()
    {
        var source = Source(battery: 80);
        Assert.Equal(80, source.Sample().BatteryPct);

        source.SetBattery(7, charging: false);

        var report = source.Sample();
        Assert.Equal(7, report.BatteryPct);
        Assert.False(report.IsCharging);
        Assert.Throws<ArgumentOutOfRangeException>(() => source.SetBattery(101));
        Assert.Throws<ArgumentOutOfRangeException>(() => source.SetBattery(double.NaN));
    }
}
