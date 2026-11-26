using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using Sar.Contracts;
using Sar.RealtimeGateway.Core;
using static Sar.RealtimeGateway.Core.Tests.TestEvents;

namespace Sar.RealtimeGateway.Core.Tests;

public sealed class LiveFeedPipelineTests
{
    private sealed class RecordingSink : ILiveMessageSink
    {
        public List<AnyLiveMessage> Sent { get; } = [];

        public Exception? Failure { get; set; }

        public ValueTask SendAsync(AnyLiveMessage message, CancellationToken cancellationToken)
        {
            if (Failure is not null)
            {
                throw Failure;
            }

            Sent.Add(message);
            return ValueTask.CompletedTask;
        }
    }

    private sealed class Subscribers(params Guid[] incidents) : ISubscriptionRegistry
    {
        public IReadOnlyCollection<Guid> SubscribedIncidents() => incidents;
    }

    private static (LiveFeedPipeline Pipeline, RecordingSink Sink) Create(params Guid[] subscribed)
    {
        var sink = new RecordingSink();
        return (new LiveFeedPipeline(sink, new Subscribers(subscribed), new FakeTimeProvider(T0.AddSeconds(30)), NullLogger<LiveFeedPipeline>.Instance), sink);
    }

    [Fact]
    public async Task Reports_become_one_positions_message_with_the_latest_position_by_device_time()
    {
        var (pipeline, sink) = Create();

        await pipeline.HandleAsync(Reports(7, P1, (1, 1, 5), (2, 2, 9), (3, 3, 7)), default);

        var message = Assert.IsType<LiveMessagePositions>(Assert.Single(sink.Sent));
        Assert.Equal(7, message.Seq);
        Assert.Null(message.FromSeq);
        Assert.Equal(Incident, message.IncidentId);
        Assert.Equal(T0.AddSeconds(30), message.Time);
        var item = Assert.Single(message.Data.Items);
        Assert.Equal((P1, 2.0, 2.0), (item.ParticipationId, item.Lat, item.Lon));
        Assert.Equal("simulator", item.SourceType);
        AssertValid(message);
    }

    [Fact]
    public async Task Comm_status_is_forwarded_with_its_sequence_and_validates()
    {
        var (pipeline, sink) = Create();

        await pipeline.HandleAsync(CommStatus(1, P1, "no-comms"), default);

        var message = Assert.IsType<LiveMessageCommStatus>(Assert.Single(sink.Sent));
        Assert.Equal((1, P1, "no-comms"), (message.Seq, message.Data.ParticipationId, message.Data.CommStatus));
        Assert.Null(message.Data.SourceFlags);
        AssertValid(message);
    }

    [Fact]
    public async Task A_source_flag_after_a_known_status_is_sent_as_comm_status_with_the_active_flags_and_a_cleared_flag_is_removed()
    {
        var (pipeline, sink) = Create();
        await pipeline.HandleAsync(CommStatus(1, P1, "ok"), default);

        await pipeline.HandleAsync(SourceFlag(2, P1, "clock-skew", active: true), default);
        await pipeline.HandleAsync(SourceFlag(3, P1, "clock-skew", active: false), default);

        var flagged = Assert.IsType<LiveMessageCommStatus>(sink.Sent[1]);
        Assert.Equal(["clock-skew"], flagged.Data.SourceFlags);
        Assert.Equal("ok", flagged.Data.CommStatus);
        var cleared = Assert.IsType<LiveMessageCommStatus>(sink.Sent[2]);
        Assert.Null(cleared.Data.SourceFlags);
        Assert.All(sink.Sent, m => AssertValid(m));
    }

    [Fact]
    public async Task A_source_flag_without_a_known_status_sends_nothing_and_the_next_message_covers_its_sequence_with_from_seq()
    {
        var (pipeline, sink) = Create();
        await pipeline.HandleAsync(Reports(1, P1, (1, 1, 1)), default);

        await pipeline.HandleAsync(SourceFlag(2, P2, "clock-skew", active: true), default);
        Assert.Single(sink.Sent);
        await pipeline.HandleAsync(Reports(3, P1, (2, 2, 2)), default);

        var next = Assert.IsType<LiveMessagePositions>(sink.Sent[1]);
        Assert.Equal((3, 2), (next.Seq, next.FromSeq)); // no false gap for the client: first = fromSeq = lastSeq + 1
        Assert.DoesNotContain(sink.Sent, m => m is LiveMessageResyncRequired);
        AssertValid(next);
    }

    [Fact]
    public async Task Operations_events_map_to_participant_and_incident_messages()
    {
        var (pipeline, sink) = Create();

        await pipeline.HandleAsync(ParticipationUpserted(4, P1), default);

        var message = Assert.IsType<LiveMessageParticipantUpserted>(Assert.Single(sink.Sent));
        Assert.Equal((4, P1, "scanning", 3, true), (message.Seq, message.Data.ParticipationId, message.Data.State, message.Data.Version, message.Data.IsSimulated));
        Assert.Equal("operations", message.Stream);
        AssertValid(message);
    }

    [Fact]
    public async Task A_skipped_sequence_sends_resync_required_for_the_stream_before_the_message()
    {
        var (pipeline, sink) = Create();
        await pipeline.HandleAsync(Reports(1, P1, (1, 1, 1)), default);

        await pipeline.HandleAsync(Reports(3, P1, (2, 2, 2)), default);

        Assert.Equal(3, sink.Sent.Count);
        var resync = Assert.IsType<LiveMessageResyncRequired>(sink.Sent[1]);
        Assert.Equal(("control", "telemetry", "stream.gap-detected"), (resync.Stream, resync.Data.Stream, resync.Data.ReasonCode));
        Assert.Null(resync.Seq);
        AssertValid(resync);
        var message = Assert.IsType<LiveMessagePositions>(sink.Sent[2]);
        Assert.Null(message.FromSeq); // the skipped event is missing, not absorbed
    }

    [Fact]
    public async Task Streams_are_sequenced_separately_per_incident_and_stream()
    {
        var (pipeline, sink) = Create();

        await pipeline.HandleAsync(Reports(1, P1, (1, 1, 1)), default);
        await pipeline.HandleAsync(ParticipationUpserted(1, P1), default); // operations stream has its own sequence

        Assert.Equal(2, sink.Sent.Count);
        Assert.DoesNotContain(sink.Sent, m => m is LiveMessageResyncRequired);
        Assert.Equal((1, 1, 0), (pipeline.CurrentSeq(Incident, LiveStreams.Telemetry), pipeline.CurrentSeq(Incident, LiveStreams.Operations), pipeline.CurrentSeq(Incident, LiveStreams.Coverage)));
    }

    [Fact]
    public async Task A_redelivered_event_is_dropped()
    {
        var (pipeline, sink) = Create();
        var envelope = Reports(5, P1, (1, 1, 1));

        await pipeline.HandleAsync(envelope, default);
        await pipeline.HandleAsync(envelope, default);

        Assert.Single(sink.Sent);
    }

    [Fact]
    public async Task A_failing_sink_throws_and_the_redelivered_event_is_sent()
    {
        var (pipeline, sink) = Create();
        var envelope = Reports(1, P1, (1, 1, 1));
        sink.Failure = new InvalidOperationException("down");

        await Assert.ThrowsAsync<InvalidOperationException>(async () => await pipeline.HandleAsync(envelope, default));
        sink.Failure = null;
        await pipeline.HandleAsync(envelope, default);

        Assert.Single(sink.Sent);
    }

    [Fact]
    public async Task Events_without_a_stream_sequence_and_unknown_events_are_not_forwarded()
    {
        var (pipeline, sink) = Create();

        await pipeline.HandleAsync(Reports(null, P1, (1, 1, 1)), default);
        await pipeline.HandleAsync(Envelope("sar.telemetry.priority-event-received.v1", 9L, new { }), default);

        Assert.Empty(sink.Sent);
    }

    [Fact]
    public async Task A_consumer_start_asks_only_the_subscribed_incidents_to_resync_that_stream_and_restarts_the_tracking()
    {
        var other = Guid.NewGuid();
        var (pipeline, sink) = Create(Incident);
        await pipeline.HandleAsync(Reports(10, P1, (1, 1, 1)), default);
        sink.Sent.Clear();

        await pipeline.OnConsumerStartedAsync(LiveStreams.Telemetry, default);

        var resync = Assert.IsType<LiveMessageResyncRequired>(Assert.Single(sink.Sent));
        Assert.Equal((Incident, "telemetry"), (resync.IncidentId, resync.Data.Stream));
        Assert.NotEqual(other, resync.IncidentId);
        // After the restart the tracking begins again: the next event is not a gap, however far the sequence has moved.
        await pipeline.HandleAsync(Reports(500, P1, (2, 2, 2)), default);
        Assert.DoesNotContain(sink.Sent.Skip(1), m => m is LiveMessageResyncRequired);
        Assert.Equal(2, sink.Sent.Count);
    }

    [Fact]
    public async Task A_consumer_start_without_subscribers_sends_nothing()
    {
        var (pipeline, sink) = Create();

        await pipeline.OnConsumerStartedAsync(LiveStreams.Operations, default);

        Assert.Empty(sink.Sent);
    }
}
