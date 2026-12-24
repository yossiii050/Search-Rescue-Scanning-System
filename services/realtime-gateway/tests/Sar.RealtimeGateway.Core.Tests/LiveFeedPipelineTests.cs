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

    private static readonly TimeSpan Window = TimeSpan.FromMilliseconds(500);

    /// <summary>The default reorder window (S9-01, OQ-161): a skipped sequence is a gap only when it is still missing after it.</summary>
    private static readonly TimeSpan Reorder = new LiveFeedOptions().ReorderWindow;

    private static (LiveFeedPipeline Pipeline, RecordingSink Sink, FakeTimeProvider Clock) CreateWithClock(params Guid[] subscribed)
    {
        var sink = new RecordingSink();
        var clock = new FakeTimeProvider(T0.AddSeconds(30));
        return (new LiveFeedPipeline(sink, new Subscribers(subscribed), clock, new LiveFeedOptions(), NullLogger<LiveFeedPipeline>.Instance), sink, clock);
    }

    private static (LiveFeedPipeline Pipeline, RecordingSink Sink) Create(params Guid[] subscribed)
    {
        var (pipeline, sink, _) = CreateWithClock(subscribed);
        return (pipeline, sink);
    }

    /// <summary>The timer callbacks run on the thread pool: wait until the pipeline has sent what it will send.</summary>
    private static async Task SettleAsync(RecordingSink sink, int count)
    {
        for (var i = 0; i < 200 && sink.Sent.Count < count; i++)
        {
            await Task.Delay(10);
        }
    }

    private static async Task FlushWindowAsync(FakeTimeProvider clock, RecordingSink sink, int expected)
    {
        clock.Advance(Window);
        await SettleAsync(sink, expected);
    }

    [Fact]
    public async Task Reports_inside_one_window_become_one_positions_message_with_the_latest_position_per_participation_by_device_time()
    {
        var (pipeline, sink, clock) = CreateWithClock();

        await pipeline.HandleAsync(Reports(7, P1, (1, 1, 5), (2, 2, 9), (3, 3, 7)), default); // P1: latest of its reports by deviceTime
        await pipeline.HandleAsync(Reports(8, P1, (4, 4, 8)), default); // older than 9: loses
        await pipeline.HandleAsync(Reports(9, P2, (5, 5, 1)), default);
        await pipeline.HandleAsync(Reports(10, P1, (6, 6, 12)), default); // newer: wins
        Assert.Empty(sink.Sent); // held until the window ends
        await FlushWindowAsync(clock, sink, 1);

        var message = Assert.IsType<LiveMessagePositions>(Assert.Single(sink.Sent));
        Assert.Equal((10, 7), (message.Seq, message.FromSeq)); // highest and lowest merged sequence
        Assert.Equal(Incident, message.IncidentId);
        Assert.Equal(T0.AddSeconds(30) + Window, message.Time);
        Assert.Equal(2, message.Data.Items.Count);
        var p1 = message.Data.Items.Single(i => i.ParticipationId == P1);
        Assert.Equal((6.0, 6.0), (p1.Lat, p1.Lon));
        Assert.Equal("simulator", p1.SourceType);
        AssertValid(message);
    }

    [Fact]
    public async Task A_single_event_in_a_window_has_no_from_seq()
    {
        var (pipeline, sink, clock) = CreateWithClock();

        await pipeline.HandleAsync(Reports(4, P1, (1, 1, 1)), default);
        await FlushWindowAsync(clock, sink, 1);

        var message = Assert.IsType<LiveMessagePositions>(Assert.Single(sink.Sent));
        Assert.Equal(4, message.Seq);
        Assert.Null(message.FromSeq);
    }

    [Fact]
    public async Task The_window_starts_with_the_first_event_and_the_next_message_comes_one_window_later_at_most_one_per_window()
    {
        var (pipeline, sink, clock) = CreateWithClock();

        await pipeline.HandleAsync(Reports(1, P1, (1, 1, 1)), default);
        clock.Advance(TimeSpan.FromMilliseconds(499));
        await Task.Delay(30);
        Assert.Empty(sink.Sent); // not yet
        await pipeline.HandleAsync(Reports(2, P1, (2, 2, 2)), default);
        clock.Advance(TimeSpan.FromMilliseconds(1));
        await SettleAsync(sink, 1);
        Assert.Equal((2, 1), (((LiveMessagePositions)sink.Sent[0]).Seq, ((LiveMessagePositions)sink.Sent[0]).FromSeq));

        await pipeline.HandleAsync(Reports(3, P1, (3, 3, 3)), default);
        await FlushWindowAsync(clock, sink, 2);
        Assert.Equal(2, sink.Sent.Count);
        Assert.Equal(3, ((LiveMessagePositions)sink.Sent[1]).Seq);
    }

    [Fact]
    public async Task A_comm_status_inside_a_window_is_delivered_after_the_flushed_batch_never_before_it()
    {
        var (pipeline, sink, clock) = CreateWithClock();
        await pipeline.HandleAsync(Reports(1, P1, (1, 1, 1)), default);
        await pipeline.HandleAsync(Reports(2, P2, (2, 2, 2)), default);

        await pipeline.HandleAsync(CommStatus(3, P1, "no-comms"), default);

        Assert.Equal(2, sink.Sent.Count);
        var batch = Assert.IsType<LiveMessagePositions>(sink.Sent[0]);
        var comm = Assert.IsType<LiveMessageCommStatus>(sink.Sent[1]);
        Assert.Equal((2, 1, 3), (batch.Seq, batch.FromSeq, comm.Seq));
        Assert.True(batch.Seq < comm.Seq);
        // The timer of the flushed batch does not send it a second time.
        clock.Advance(Window * 2);
        await Task.Delay(50);
        Assert.Equal(2, sink.Sent.Count);
    }

    [Fact]
    public async Task Batches_are_per_incident()
    {
        var otherIncident = Guid.NewGuid();
        var (pipeline, sink, clock) = CreateWithClock();

        await pipeline.HandleAsync(Reports(1, P1, (1, 1, 1)), default);
        await pipeline.HandleAsync(Reports(1, P2, (2, 2, 2)) with { IncidentId = otherIncident }, default);
        await FlushWindowAsync(clock, sink, 2);

        Assert.Equal(2, sink.Sent.Count);
        Assert.Equal(2, sink.Sent.OfType<LiveMessagePositions>().Select(m => m.IncidentId).Distinct().Count());
    }

    [Fact]
    public async Task A_forced_flush_ends_the_window_and_the_next_batch_gets_a_full_window()
    {
        var (pipeline, sink, clock) = CreateWithClock();
        await pipeline.HandleAsync(Reports(1, P1, (1, 1, 1)), default);
        clock.Advance(TimeSpan.FromMilliseconds(400));
        await pipeline.HandleAsync(CommStatus(2, P1, "no-comms"), default); // flushes the batch and ends its window
        await pipeline.HandleAsync(Reports(3, P1, (2, 2, 2)), default); // a new window starts now

        clock.Advance(TimeSpan.FromMilliseconds(150)); // 550 ms after the first batch started, 150 ms after the new one
        await Task.Delay(50);
        Assert.Equal(2, sink.Sent.Count); // the old timer must not flush the new batch early

        clock.Advance(TimeSpan.FromMilliseconds(350));
        await SettleAsync(sink, 3);
        Assert.Equal(3, ((LiveMessagePositions)sink.Sent[2]).Seq);
    }

    [Fact]
    public async Task A_failing_batch_flush_on_the_event_path_keeps_the_batch_and_the_redelivered_event_sends_it()
    {
        var (pipeline, sink, clock) = CreateWithClock();
        await pipeline.HandleAsync(Reports(1, P1, (1, 1, 1)), default);
        var comm = CommStatus(2, P1, "no-comms");
        sink.Failure = new InvalidOperationException("down");

        await Assert.ThrowsAsync<InvalidOperationException>(async () => await pipeline.HandleAsync(comm, default));
        sink.Failure = null;
        await pipeline.HandleAsync(comm, default);

        Assert.Equal(2, sink.Sent.Count);
        Assert.Equal(1, Assert.IsType<LiveMessagePositions>(sink.Sent[0]).Seq);
        Assert.Equal(2, Assert.IsType<LiveMessageCommStatus>(sink.Sent[1]).Seq);
        clock.Advance(Window * 2);
        await Task.Delay(30);
        Assert.Equal(2, sink.Sent.Count);
    }

    [Fact]
    public async Task A_batch_that_could_not_be_sent_is_kept_and_sent_in_the_next_window()
    {
        var (pipeline, sink, clock) = CreateWithClock();
        await pipeline.HandleAsync(Reports(1, P1, (1, 1, 1)), default);
        sink.Failure = new InvalidOperationException("down");
        clock.Advance(Window);
        await Task.Delay(100);
        Assert.Empty(sink.Sent);

        sink.Failure = null;
        await pipeline.HandleAsync(Reports(2, P1, (2, 2, 2)), default);
        await FlushWindowAsync(clock, sink, 1);

        var message = Assert.IsType<LiveMessagePositions>(Assert.Single(sink.Sent));
        Assert.Equal((2, 1), (message.Seq, message.FromSeq)); // nothing was lost, and no false gap
    }

    [Fact]
    public async Task The_client_algorithm_sees_no_false_gap_over_a_ten_minute_run_and_position_messages_without_a_forced_flush_are_a_window_apart()
    {
        // 10 simulated minutes: 20 participants report every 2 s (one event each, as the telemetry service publishes), a comm status
        // changes now and then, and a source flag arrives for a participation whose status is unknown (absorbed).
        var (pipeline, sink, clock) = CreateWithClock();
        var participants = Enumerable.Range(0, 20).Select(i => Guid.NewGuid()).ToList();
        long seq = 0;
        var step = TimeSpan.FromMilliseconds(100);
        for (var tick = 0; tick < 6000; tick++)
        {
            foreach (var (participant, index) in participants.Select((p, i) => (p, i)))
            {
                if (tick % 20 == index % 20)
                {
                    await pipeline.HandleAsync(Reports(++seq, participant, (31.7, 35.2, tick)), default);
                }
            }

            if (tick % 977 == 500)
            {
                await pipeline.HandleAsync(CommStatus(++seq, participants[0], tick % 2 == 0 ? "no-comms" : "ok"), default);
            }

            if (tick % 1500 == 700)
            {
                await pipeline.HandleAsync(SourceFlag(++seq, Guid.NewGuid(), "clock-skew", active: true), default);
            }

            clock.Advance(step);
            if (tick % 50 == 0)
            {
                await Task.Delay(1); // let the timer callbacks of the thread pool run
            }
        }

        clock.Advance(Window);
        await Task.Delay(200);

        // The C2 algorithm (ICD-002 section 1, step 4), per stream, starting from a snapshot at sequence 0.
        long last = 0;
        foreach (var message in sink.Sent)
        {
            var (first, high) = message switch
            {
                LiveMessagePositions m => (m.FromSeq ?? m.Seq, m.Seq),
                LiveMessageCommStatus m => (m.FromSeq ?? m.Seq, m.Seq),
                LiveMessageResyncRequired => throw new InvalidOperationException("resync-required was sent in a gap-free run"),
                _ => throw new InvalidOperationException(message.GetType().Name),
            };
            Assert.True(first == last + 1, $"gap: last {last}, message {first}..{high}");
            last = high;
        }

        Assert.Equal(seq, last); // everything produced reached the client
        var positionTimes = sink.Sent.OfType<LiveMessagePositions>().Select(m => m.Time).ToList();
        Assert.True(positionTimes.Count < 1300, $"{positionTimes.Count} position messages for 600 s"); // at most 1200 windows plus early flushes
        // A position message that is not followed by a comm-status (a forced flush) came from a window of its own: it is at least one
        // window after the previous position message.
        for (var i = 1; i < sink.Sent.Count - 1; i++)
        {
            if (sink.Sent[i] is LiveMessagePositions now && sink.Sent[i - 1] is LiveMessagePositions before && sink.Sent[i + 1] is not LiveMessageCommStatus)
            {
                Assert.True(now.Time - before.Time >= Window, $"{before.Time:O} then {now.Time:O}");
            }
        }

        Assert.Equal(sink.Sent.OfType<LiveMessageCommStatus>().Count() + positionTimes.Count, sink.Sent.Count);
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
        var (pipeline, sink, clock) = CreateWithClock();
        await pipeline.HandleAsync(Reports(1, P1, (1, 1, 1)), default);
        await FlushWindowAsync(clock, sink, 1);

        await pipeline.HandleAsync(SourceFlag(2, P2, "clock-skew", active: true), default);
        Assert.Single(sink.Sent);
        await pipeline.HandleAsync(Reports(3, P1, (2, 2, 2)), default);
        await FlushWindowAsync(clock, sink, 2);

        var next = Assert.IsType<LiveMessagePositions>(sink.Sent[1]);
        Assert.Equal((3, 2), (next.Seq, next.FromSeq)); // no false gap for the client: first = fromSeq = lastSeq + 1
        Assert.DoesNotContain(sink.Sent, m => m is LiveMessageResyncRequired);
        AssertValid(next);
    }

    [Fact]
    public async Task An_absorbed_source_flag_inside_a_window_is_merged_into_the_batch()
    {
        var (pipeline, sink, clock) = CreateWithClock();
        await pipeline.HandleAsync(Reports(1, P1, (1, 1, 1)), default);
        await pipeline.HandleAsync(SourceFlag(2, P2, "clock-skew", active: true), default);
        await pipeline.HandleAsync(Reports(3, P1, (2, 2, 2)), default);

        await FlushWindowAsync(clock, sink, 1);

        var message = Assert.IsType<LiveMessagePositions>(Assert.Single(sink.Sent));
        Assert.Equal((3, 1), (message.Seq, message.FromSeq));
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

    /// <summary>S9-02 (S8-10 AC 2): a user participation (owner set, not simulated) reaches the C2 live stream; the owner stays in operations (NFR-702).</summary>
    [Fact]
    public async Task A_user_participation_is_forwarded_to_the_live_stream_without_its_owner()
    {
        var (pipeline, sink) = Create();
        var owner = Guid.Parse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1");

        await pipeline.HandleAsync(Envelope(ConsumedEvents.ParticipationUpserted, 2, new ParticipationUpsertedData
        {
            ParticipationId = P2,
            UserId = owner,
            DisplayName = "Field user",
            State = "joined",
            StateChangedAt = T0,
            TrustLevel = "trained",
            IsSimulated = false,
            CollectionWindows = [],
            Version = 1,
        }), default);

        var message = Assert.IsType<LiveMessageParticipantUpserted>(Assert.Single(sink.Sent));
        Assert.Equal((2, P2, "joined", false), (message.Seq, message.Data.ParticipationId, message.Data.State, message.Data.IsSimulated));
        var json = AssertValid(message);
        Assert.Equal("participant.upserted.v1", json.GetProperty("type").GetString());
        Assert.False(json.GetProperty("data").TryGetProperty("userId", out _));
        Assert.DoesNotContain(owner.ToString("D"), json.GetRawText(), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task The_incident_commander_appointment_and_opened_at_are_forwarded()
    {
        var (pipeline, sink) = Create();
        var openedAt = DateTimeOffset.Parse("2026-12-03T08:00:00Z", System.Globalization.CultureInfo.InvariantCulture);

        await pipeline.HandleAsync(ParticipationUpserted(1, P1, ["incident-commander"]), default);
        var data = System.Text.Json.JsonSerializer.Deserialize<IncidentUpdatedData>($$$"""
            {"incident":{"incidentId":"{{{Incident}}}","name":"Exercise","mode":"exercise","state":"open","primaryReferencePoint":{"lat":31.77,"lon":35.21},
            "searchArea":{"type":"Polygon","coordinates":[[[35.21,31.77],[35.211,31.77],[35.211,31.771],[35.21,31.77]]]},"searchAreaShape":{"type":"circle","radiusM":500},
            "openedAt":"2026-12-03T08:00:00Z","version":1},"openedAt":"2026-12-03T08:00:00Z",
            "settings":{"samplingIntervalSec":5,"uploadIntervalSec":10,"noCommsAfterSec":60,"lostContactAfterSec":300,"lowAccuracyThresholdM":50,"lowBatteryPct":20,"criticalBatteryPct":10}}
            """, ContractJson.Options)!;
        await pipeline.HandleAsync(Envelope(ConsumedEvents.IncidentUpdated, 2, data), default);

        var participant = Assert.IsType<LiveMessageParticipantUpserted>(sink.Sent[0]);
        Assert.Equal(["incident-commander"], participant.Data.Appointments);
        AssertValid(participant);
        var incident = Assert.IsType<LiveMessageIncidentUpdated>(sink.Sent[1]);
        Assert.Equal(openedAt, incident.Data.OpenedAt);
        AssertValid(incident);
    }

    [Fact]
    public async Task A_skipped_sequence_flushes_the_pending_batch_then_sends_resync_required_before_the_new_batch()
    {
        var (pipeline, sink, clock) = CreateWithClock();
        await pipeline.HandleAsync(Reports(1, P1, (1, 1, 1)), default);

        await pipeline.HandleAsync(Reports(3, P1, (2, 2, 2)), default);
        clock.Advance(Reorder); // sequence 2 never arrives: the gap is declared when the reorder window ends
        await SettleAsync(sink, 2);
        await FlushWindowAsync(clock, sink, 3);

        Assert.Equal(3, sink.Sent.Count);
        Assert.Equal(1, Assert.IsType<LiveMessagePositions>(sink.Sent[0]).Seq);
        var resync = Assert.IsType<LiveMessageResyncRequired>(sink.Sent[1]);
        Assert.Equal(("control", "telemetry", "stream.gap-detected"), (resync.Stream, resync.Data.Stream, resync.Data.ReasonCode));
        Assert.Null(resync.Seq);
        AssertValid(resync);
        var message = Assert.IsType<LiveMessagePositions>(sink.Sent[2]);
        Assert.Equal(3, message.Seq);
        Assert.Null(message.FromSeq); // the skipped event is missing, not merged
    }

    [Fact]
    public async Task Streams_are_sequenced_separately_per_incident_and_stream()
    {
        var (pipeline, sink, clock) = CreateWithClock();

        await pipeline.HandleAsync(Reports(1, P1, (1, 1, 1)), default);
        await pipeline.HandleAsync(ParticipationUpserted(1, P1), default); // operations stream has its own sequence
        await FlushWindowAsync(clock, sink, 2);

        Assert.Equal(2, sink.Sent.Count);
        Assert.DoesNotContain(sink.Sent, m => m is LiveMessageResyncRequired);
        Assert.Equal((1, 1, 0), (pipeline.CurrentSeq(Incident, LiveStreams.Telemetry), pipeline.CurrentSeq(Incident, LiveStreams.Operations), pipeline.CurrentSeq(Incident, LiveStreams.Coverage)));
    }

    [Fact]
    public async Task A_redelivered_event_is_dropped()
    {
        var (pipeline, sink, clock) = CreateWithClock();
        var envelope = Reports(5, P1, (1, 1, 1));

        await pipeline.HandleAsync(envelope, default);
        await pipeline.HandleAsync(envelope, default);
        await FlushWindowAsync(clock, sink, 1);
        await Task.Delay(30);

        Assert.Single(sink.Sent);
    }

    [Fact]
    public async Task A_failing_sink_throws_and_the_redelivered_event_is_sent()
    {
        var (pipeline, sink) = Create();
        var envelope = CommStatus(1, P1, "no-comms");
        sink.Failure = new InvalidOperationException("down");

        await Assert.ThrowsAsync<InvalidOperationException>(async () => await pipeline.HandleAsync(envelope, default));
        sink.Failure = null;
        await pipeline.HandleAsync(envelope, default);

        Assert.Single(sink.Sent);
    }

    [Fact]
    public async Task Events_without_a_stream_sequence_and_unknown_events_are_not_forwarded()
    {
        var (pipeline, sink, clock) = CreateWithClock();

        await pipeline.HandleAsync(Reports(null, P1, (1, 1, 1)), default);
        await pipeline.HandleAsync(Envelope("sar.telemetry.priority-event-received.v1", 9L, new { }), default);
        clock.Advance(Window * 2);
        await Task.Delay(30);

        Assert.Empty(sink.Sent);
    }

    [Fact]
    public async Task A_consumer_start_asks_only_the_subscribed_incidents_to_resync_that_stream_drops_the_pending_batch_and_restarts_the_tracking()
    {
        var (pipeline, sink, clock) = CreateWithClock(Incident);
        await pipeline.HandleAsync(Reports(10, P1, (1, 1, 1)), default);

        await pipeline.OnConsumerStartedAsync(LiveStreams.Telemetry, default);

        var resync = Assert.IsType<LiveMessageResyncRequired>(Assert.Single(sink.Sent));
        Assert.Equal((Incident, "telemetry"), (resync.IncidentId, resync.Data.Stream));
        clock.Advance(Window * 2);
        await Task.Delay(30);
        Assert.Single(sink.Sent); // the batch from before the restart is stale: not sent
        // After the restart the tracking begins again: the next event is not a gap, however far the sequence has moved.
        await pipeline.HandleAsync(Reports(500, P1, (2, 2, 2)), default);
        await FlushWindowAsync(clock, sink, 2);
        Assert.Equal(2, sink.Sent.Count);
        Assert.Equal(500, Assert.IsType<LiveMessagePositions>(sink.Sent[1]).Seq);
    }

    [Fact]
    public async Task A_consumer_start_without_subscribers_sends_nothing()
    {
        var (pipeline, sink) = Create();

        await pipeline.OnConsumerStartedAsync(LiveStreams.Operations, default);

        Assert.Empty(sink.Sent);
    }

    // ---- the coverage stream (S3-08, ICD-002 sections 5.3 and 5.7) ----

    [Fact]
    public async Task Coverage_events_are_forwarded_at_once_as_coverage_messages_with_their_sequence_and_validate()
    {
        var (pipeline, sink) = Create();
        var item = Guid.NewGuid();
        var removed = Guid.NewGuid();

        await pipeline.HandleAsync(CoverageUpdated(4, item, removed), default);
        await pipeline.HandleAsync(CoverageGaps(5), default);

        Assert.Equal(2, sink.Sent.Count); // not batched
        var updated = Assert.IsType<LiveMessageCoverageUpdated>(sink.Sent[0]);
        Assert.Equal((Incident, 4L, null), (updated.IncidentId, updated.Seq, updated.FromSeq));
        Assert.Equal(item, Assert.Single(updated.Data.Upserted).ItemId);
        Assert.Equal(removed, Assert.Single(updated.Data.RemovedItemIds));
        Assert.Equal(12.5, updated.Data.Stats.SearchArea.CoveredPct);
        var gaps = Assert.IsType<LiveMessageCoverageGaps>(sink.Sent[1]);
        Assert.Equal(5, gaps.Seq);
        Assert.True(gaps.Data.IsEstimate);
        Assert.Equal("coverage.updated.v1", AssertValid(sink.Sent[0]).GetProperty("type").GetString());
        Assert.Equal("coverage", AssertValid(sink.Sent[0]).GetProperty("stream").GetString());
        Assert.Equal("coverage.gaps.v1", AssertValid(sink.Sent[1]).GetProperty("type").GetString());
        Assert.Equal(5, pipeline.CurrentSeq(Incident, LiveStreams.Coverage));
    }

    /// <summary>Sprint 5 (ICD-004 v0.4, ICD-002 section 5.9 to 5.11): the new operations events are forwarded as live messages with their stream sequence.</summary>
    [Fact]
    public async Task Sprint_5_operations_events_are_forwarded_in_sequence_without_a_gap()
    {
        var (pipeline, sink) = Create();
        var participation = Guid.NewGuid();
        var subject = new { subjectId = Guid.NewGuid(), incidentId = Incident, displayLabel = "Unknown", hasPhoto = false, version = 1 };
        var point = new { referencePointId = Guid.NewGuid(), incidentId = Incident, type = "pls", location = new { lat = 31.0, lon = 34.9 }, isPrimary = false, version = 1 };
        var entry = new { entryId = Guid.NewGuid(), incidentId = Incident, logSeq = 1, serverTime = T0, actor = "dev:ic", type = "subject-added", refs = Array.Empty<object>(), data = new { } };

        await pipeline.HandleAsync(ParticipationUpserted(1, participation), default);
        await pipeline.HandleAsync(Envelope(ConsumedEvents.LogEntryAppended, 2, entry), default);
        await pipeline.HandleAsync(Envelope(ConsumedEvents.SubjectUpserted, 3, subject), default);
        await pipeline.HandleAsync(Envelope(ConsumedEvents.ReferencePointUpserted, 4, point), default);
        await pipeline.HandleAsync(ParticipationUpserted(5, participation), default);

        Assert.DoesNotContain(sink.Sent, m => m is LiveMessageResyncRequired);
        Assert.Equal(5, pipeline.CurrentSeq(Incident, LiveStreams.Operations));
        Assert.Equal(
            ["participant.upserted.v1", "log.entry-added.v1", "subject.updated.v1", "reference-point.upserted.v1", "participant.upserted.v1"],
            sink.Sent.Select(m => AssertValid(m).GetProperty("type").GetString()));
        // The log message goes to the holders of log.view only: the next message everybody gets covers its sequence number (ICD-002 section 2.2 rule 6).
        Assert.Equal((3L, 2L), (((LiveMessageSubjectUpdated)sink.Sent[2]).Seq, ((LiveMessageSubjectUpdated)sink.Sent[2]).FromSeq));
    }

    [Fact]
    public async Task Coverage_messages_leave_in_ascending_sequence_order_and_a_redelivery_is_dropped()
    {
        var (pipeline, sink) = Create();

        await pipeline.HandleAsync(CoverageUpdated(1), default);
        await pipeline.HandleAsync(CoverageUpdated(2), default);
        await pipeline.HandleAsync(CoverageUpdated(2), default); // redelivery
        await pipeline.HandleAsync(CoverageUpdated(1), default); // older
        await pipeline.HandleAsync(CoverageGaps(3), default);

        Assert.Equal([1L, 2L, 3L], sink.Sent.Select(m => m switch { LiveMessageCoverageUpdated u => u.Seq, LiveMessageCoverageGaps g => g.Seq, _ => -1 }));
    }

    [Fact]
    public async Task A_skipped_coverage_sequence_sends_resync_required_for_the_coverage_stream_before_the_message()
    {
        var (pipeline, sink, clock) = CreateWithClock();
        await pipeline.HandleAsync(CoverageUpdated(1), default);

        await pipeline.HandleAsync(CoverageUpdated(4), default);
        Assert.Single(sink.Sent); // held: sequences 2 and 3 may still arrive
        clock.Advance(Reorder);
        await SettleAsync(sink, 3);

        Assert.Equal(3, sink.Sent.Count);
        var resync = Assert.IsType<LiveMessageResyncRequired>(sink.Sent[1]);
        Assert.Equal(("coverage", "stream.gap-detected"), (resync.Data.Stream, resync.Data.ReasonCode));
        Assert.Equal(4, Assert.IsType<LiveMessageCoverageUpdated>(sink.Sent[2]).Seq);
        AssertValid(resync);
    }

    [Fact]
    public async Task The_coverage_sequence_is_tracked_separately_from_the_other_streams_and_other_incidents()
    {
        var (pipeline, sink) = Create();
        var other = Guid.Parse("22222222-2222-4222-8222-222222222222");

        await pipeline.HandleAsync(CoverageUpdated(1), default);
        await pipeline.HandleAsync(CommStatus(1, P1, "ok"), default); // sequence 1 of the telemetry stream: no gap
        await pipeline.HandleAsync(CoverageUpdated(1) with { IncidentId = other }, default);

        Assert.DoesNotContain(sink.Sent, m => m is LiveMessageResyncRequired);
        Assert.Equal((1, 1, 0), (pipeline.CurrentSeq(Incident, LiveStreams.Coverage), pipeline.CurrentSeq(Incident, LiveStreams.Telemetry), pipeline.CurrentSeq(Incident, LiveStreams.Operations)));
        Assert.Equal(1, pipeline.CurrentSeq(other, LiveStreams.Coverage));
        Assert.Equal(0, pipeline.CurrentSeq(other, LiveStreams.Telemetry));
    }

    [Fact]
    public async Task A_coverage_consumer_start_asks_the_subscribed_incidents_to_resync_only_the_coverage_stream()
    {
        var (pipeline, sink) = Create(Incident);
        await pipeline.HandleAsync(CoverageUpdated(7), default);
        sink.Sent.Clear();

        await pipeline.OnConsumerStartedAsync(LiveStreams.Coverage, default);

        var resync = Assert.IsType<LiveMessageResyncRequired>(Assert.Single(sink.Sent));
        Assert.Equal(("coverage", "stream.gap-detected"), (resync.Data.Stream, resync.Data.ReasonCode));
        // The tracking restarts: the next message is accepted whatever its sequence.
        await pipeline.HandleAsync(CoverageUpdated(9), default);
        Assert.IsType<LiveMessageCoverageUpdated>(sink.Sent[^1]);
        Assert.Single(sink.Sent.OfType<LiveMessageResyncRequired>());
    }

    [Fact]
    public async Task A_coverage_event_with_unreadable_data_throws_so_that_the_bus_redelivers_it()
    {
        var (pipeline, sink) = Create();
        var broken = CoverageUpdated(1) with { Data = System.Text.Json.JsonSerializer.SerializeToElement(new { unexpected = true }) };

        await Assert.ThrowsAnyAsync<System.Text.Json.JsonException>(async () => await pipeline.HandleAsync(broken, default));
        // Nothing was sent and the sequence did not move: the bus redelivers (up to its MaxDeliver) and the next good event is still accepted.
        Assert.Empty(sink.Sent);
        Assert.Equal(0, pipeline.CurrentSeq(Incident, LiveStreams.Coverage));
        await pipeline.HandleAsync(CoverageUpdated(1), default);
        Assert.Equal(1, pipeline.CurrentSeq(Incident, LiveStreams.Coverage));
    }

    [Fact]
    public async Task An_event_that_arrives_before_a_lower_sequence_is_held_and_both_leave_in_order_without_resync()
    {
        // S9-01, OQ-152: operations publishes one stream through one outbox relay per module, so sequence 3 can reach the gateway before 2.
        var (pipeline, sink) = Create();
        await pipeline.HandleAsync(ParticipationUpserted(1, P1), default);

        await pipeline.HandleAsync(ParticipationUpserted(3, P1), default);
        Assert.Single(sink.Sent); // 3 waits for 2
        await pipeline.HandleAsync(ParticipationUpserted(2, P1), default);

        Assert.DoesNotContain(sink.Sent, m => m is LiveMessageResyncRequired);
        Assert.Equal([1L, 2L, 3L], sink.Sent.Select(m => Assert.IsType<LiveMessageParticipantUpserted>(m).Seq));
        Assert.Equal(3, pipeline.CurrentSeq(Incident, LiveStreams.Operations));
    }

    [Fact]
    public async Task Several_out_of_order_events_are_released_in_sequence_order_when_the_hole_fills()
    {
        var (pipeline, sink) = Create();
        await pipeline.HandleAsync(ParticipationUpserted(1, P1), default);

        await pipeline.HandleAsync(ParticipationUpserted(5, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(3, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(4, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(3, P1), default); // a redelivery of a held event is dropped
        Assert.Single(sink.Sent);
        await pipeline.HandleAsync(ParticipationUpserted(2, P1), default);

        Assert.DoesNotContain(sink.Sent, m => m is LiveMessageResyncRequired);
        Assert.Equal([1L, 2L, 3L, 4L, 5L], sink.Sent.Select(m => Assert.IsType<LiveMessageParticipantUpserted>(m).Seq));
    }

    [Fact]
    public async Task A_late_event_inside_the_window_is_not_dropped_as_a_redelivery_and_the_window_timer_then_does_nothing()
    {
        var (pipeline, sink, clock) = CreateWithClock();
        await pipeline.HandleAsync(ParticipationUpserted(1, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(3, P1), default);

        clock.Advance(Reorder / 2);
        await pipeline.HandleAsync(ParticipationUpserted(2, P1), default);
        clock.Advance(Reorder);
        await Task.Delay(50);

        Assert.Equal([1L, 2L, 3L], sink.Sent.Select(m => Assert.IsType<LiveMessageParticipantUpserted>(m).Seq));
    }

    [Fact]
    public async Task A_sequence_still_missing_when_the_window_ends_is_a_gap_and_only_the_events_up_to_the_next_hole_leave()
    {
        var (pipeline, sink, clock) = CreateWithClock(Incident);
        await pipeline.HandleAsync(ParticipationUpserted(1, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(3, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(4, P1), default);
        clock.Advance(Reorder / 2);
        await pipeline.HandleAsync(ParticipationUpserted(7, P1), default); // after a second hole, held since later

        clock.Advance(Reorder / 2);
        await SettleAsync(sink, 4);

        Assert.Equal(4, sink.Sent.Count);
        var resync = Assert.IsType<LiveMessageResyncRequired>(sink.Sent[1]);
        Assert.Equal(("operations", "stream.gap-detected"), (resync.Data.Stream, resync.Data.ReasonCode));
        Assert.Equal(3, Assert.IsType<LiveMessageParticipantUpserted>(sink.Sent[2]).Seq);
        Assert.Equal(4, Assert.IsType<LiveMessageParticipantUpserted>(sink.Sent[3]).Seq);

        // Sequence 7 got its own window: a late 5 and 6 still make it leave without another resync.
        await pipeline.HandleAsync(ParticipationUpserted(5, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(6, P1), default);
        Assert.Equal([5L, 6L, 7L], sink.Sent.Skip(4).Select(m => Assert.IsType<LiveMessageParticipantUpserted>(m).Seq));
        Assert.Single(sink.Sent, m => m is LiveMessageResyncRequired);
    }

    [Fact]
    public async Task A_later_hole_gets_its_own_full_window_when_the_first_hole_fills()
    {
        // S10-03: hole A (2) opens at 0, hole B (4) shortly before A's window ends.
        var (pipeline, sink, clock) = CreateWithClock(Incident);
        await pipeline.HandleAsync(ParticipationUpserted(1, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(3, P1), default);
        clock.Advance(Reorder * 0.9);
        await pipeline.HandleAsync(ParticipationUpserted(5, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(2, P1), default);

        clock.Advance(Reorder / 2); // past A's window, inside B's
        await Task.Delay(50);
        await pipeline.HandleAsync(ParticipationUpserted(4, P1), default);

        Assert.DoesNotContain(sink.Sent, m => m is LiveMessageResyncRequired);
        Assert.Equal([1L, 2L, 3L, 4L, 5L], sink.Sent.Select(m => Assert.IsType<LiveMessageParticipantUpserted>(m).Seq));
    }

    [Fact]
    public async Task A_later_hole_that_never_fills_is_one_gap_a_full_window_after_the_first_hole_filled()
    {
        var (pipeline, sink, clock) = CreateWithClock(Incident);
        await pipeline.HandleAsync(ParticipationUpserted(1, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(3, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(5, P1), default);
        clock.Advance(Reorder * 0.9);
        await pipeline.HandleAsync(ParticipationUpserted(2, P1), default);

        clock.Advance(Reorder * 0.9);
        await Task.Delay(50);
        Assert.Equal(3, sink.Sent.Count); // 4 still has time

        clock.Advance(Reorder * 0.1);
        await SettleAsync(sink, 5);
        Assert.Equal(5, sink.Sent.Count);
        Assert.IsType<LiveMessageResyncRequired>(sink.Sent[3]);
        Assert.Equal(5, Assert.IsType<LiveMessageParticipantUpserted>(sink.Sent[4]).Seq);
        clock.Advance(Reorder * 2);
        await Task.Delay(50);
        Assert.Single(sink.Sent, m => m is LiveMessageResyncRequired);
    }

    [Fact]
    public async Task A_redelivery_a_new_event_or_a_partial_fill_of_the_same_hole_does_not_extend_its_window()
    {
        var (pipeline, sink, clock) = CreateWithClock(Incident);
        await pipeline.HandleAsync(ParticipationUpserted(1, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(4, P1), default); // hole: 2 and 3
        clock.Advance(Reorder * 0.9);
        await pipeline.HandleAsync(ParticipationUpserted(4, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(5, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(2, P1), default);

        clock.Advance(Reorder * 0.1);
        await SettleAsync(sink, 5);

        Assert.Equal(5, sink.Sent.Count); // 1, 2, resync for 3, 4, 5
        Assert.IsType<LiveMessageResyncRequired>(sink.Sent[2]);
    }

    [Fact]
    public async Task A_consumer_restart_drops_the_held_events()
    {
        var (pipeline, sink, clock) = CreateWithClock(Incident);
        await pipeline.HandleAsync(ParticipationUpserted(1, P1), default);
        await pipeline.HandleAsync(ParticipationUpserted(3, P1), default);

        await pipeline.OnConsumerStartedAsync(LiveStreams.Operations, default);
        clock.Advance(Reorder);
        await Task.Delay(50);

        Assert.Equal(2, sink.Sent.Count); // sequence 1, then the resync of the restart; the held 3 is stale (the clients reload)
        Assert.IsType<LiveMessageResyncRequired>(sink.Sent[1]);
    }

    [Fact]
    public async Task Without_a_reorder_window_a_skipped_sequence_is_a_gap_at_once()
    {
        var sink = new RecordingSink();
        var pipeline = new LiveFeedPipeline(sink, new Subscribers(), new FakeTimeProvider(T0), new LiveFeedOptions { ReorderWindow = TimeSpan.Zero }, NullLogger<LiveFeedPipeline>.Instance);
        await pipeline.HandleAsync(ParticipationUpserted(1, P1), default);

        await pipeline.HandleAsync(ParticipationUpserted(3, P1), default);

        Assert.Equal(3, sink.Sent.Count);
        Assert.IsType<LiveMessageResyncRequired>(sink.Sent[1]);
        Assert.Equal(3, Assert.IsType<LiveMessageParticipantUpserted>(sink.Sent[2]).Seq);
    }
}
