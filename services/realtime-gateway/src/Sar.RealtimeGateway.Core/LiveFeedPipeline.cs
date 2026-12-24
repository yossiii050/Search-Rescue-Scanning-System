using System.Collections.Concurrent;
using Microsoft.Extensions.Logging;
using Sar.Contracts;
using Sar.Messaging;
using EventEnvelope = Sar.Messaging.EventEnvelope;

namespace Sar.RealtimeGateway.Core;

/// <summary>
/// Turns producer events into live messages (ICD-002) and hands them to the sink. Holds only what it can rebuild: the last producer
/// sequence seen per (incident, stream), and the last communication status and active source flags per participation. Clients recover
/// through snapshots, so a restart loses nothing durable (ADR-0005: the gateway is stateless).
/// <para>
/// Sequencing: an event with a sequence at or below the last one seen is a duplicate and is dropped; a skipped sequence is a gap, and the
/// subscribed clients get <c>stream.resync-required.v1</c> before the message. An event that has no live message (a source flag of a
/// participation whose status is not known) still advances the stream: the next message carries <c>fromSeq</c> from it, so the client sees
/// no false gap (ICD-002 section 1, merged messages).
/// </para>
/// <para>
/// Reorder window (S9-01, OQ-152, OQ-161): a producer may publish one stream through several outbox relays (<c>operations</c> runs one per
/// module), so an event can reach the gateway before an event with a lower sequence. An event after a skipped sequence is held for
/// <see cref="LiveFeedOptions.ReorderWindow"/>; when the missing events arrive, everything leaves in sequence order. Only a sequence still
/// missing when the window ends is a gap.
/// </para>
/// </summary>
public sealed partial class LiveFeedPipeline(ILiveMessageSink sink, ISubscriptionRegistry subscriptions, TimeProvider time, LiveFeedOptions options, ILogger<LiveFeedPipeline> logger) : IDisposable
{
    private readonly ConcurrentDictionary<(Guid Incident, string Stream), StreamState> _streams = new();
    private readonly ConcurrentDictionary<(Guid Incident, Guid Participation), ParticipantState> _participants = new();

    /// <summary>The highest producer sequence seen for the stream since this instance started (0 when none): the <c>subscribeIncident</c> result.</summary>
    public long CurrentSeq(Guid incidentId, string stream) =>
        _streams.TryGetValue((incidentId, stream), out var state) ? Math.Max(0, Volatile.Read(ref state.LastSeenValue)) : 0;

    /// <summary>Handles one event. Throws when the sink fails, so the bus redelivers the event.</summary>
    public async ValueTask HandleAsync(EventEnvelope envelope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(envelope);
        if (ConsumedEvents.StreamOf(envelope.Type) is not { } stream)
        {
            return;
        }

        if (envelope.StreamSeq is not { } seq)
        {
            LogMissingSequence(envelope.Type, envelope.Id);
            return;
        }

        var state = _streams.GetOrAdd((envelope.IncidentId, stream), _ => new StreamState());
        await state.Lock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (state.LastSeen is { } last)
            {
                if (seq <= last || state.Held.ContainsKey(seq))
                {
                    return; // a redelivery
                }

                if (seq > last + 1)
                {
                    if (options.ReorderWindow > TimeSpan.Zero && state.Held.Count < MaxHeldPerStream)
                    {
                        state.Held.Add(seq, envelope);
                        ArmReorder(state, envelope.IncidentId, stream);
                        return; // the events before it may still be on their way
                    }

                    await ReleaseHeldAsync(state, envelope.IncidentId, stream, untilEmpty: true, cancellationToken).ConfigureAwait(false);
                    if (state.LastSeen is { } now && seq <= now)
                    {
                        return;
                    }

                    if (state.LastSeen is { } before && seq > before + 1)
                    {
                        await DeclareGapAsync(state, envelope.IncidentId, stream, before, seq, cancellationToken).ConfigureAwait(false);
                    }
                }
            }

            await ProcessAsync(state, envelope, seq, cancellationToken).ConfigureAwait(false);
            await ReleaseConsecutiveAsync(state, envelope.IncidentId, stream, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            state.Lock.Release();
        }
    }

    /// <summary>At most this many events are held per stream while the window waits for a missing sequence; one more declares the gap at once.</summary>
    private const int MaxHeldPerStream = 1000;

    /// <summary>Declares a gap: the pending batch leaves first, then <c>stream.resync-required.v1</c>. The caller holds the stream lock.</summary>
    private async ValueTask DeclareGapAsync(StreamState state, Guid incidentId, string stream, long last, long received, CancellationToken cancellationToken)
    {
        LogGap(incidentId, stream, last, received);
        await FlushAsync(state, incidentId, cancellationToken).ConfigureAwait(false);
        await SendResyncAsync(incidentId, stream, cancellationToken).ConfigureAwait(false);
        state.AbsorbedFrom = null; // the skipped events are missing, not absorbed
    }

    /// <summary>
    /// Processes the held events that now follow the last sequence without a hole. When that closed a hole and events are still held, the
    /// next hole gets a full window of its own (S10-03). The caller holds the stream lock.
    /// </summary>
    private async ValueTask ReleaseConsecutiveAsync(StreamState state, Guid incidentId, string stream, CancellationToken cancellationToken)
    {
        state.PruneHeld();
        var holeClosed = false;
        while (state.LastSeen is { } last && state.Held.TryGetValue(last + 1, out var next))
        {
            await ProcessAsync(state, next, last + 1, cancellationToken).ConfigureAwait(false);
            state.Held.Remove(last + 1); // after the send: a failed send keeps it held, and the window retries it
            holeClosed = true;
        }

        if (state.Held.Count == 0)
        {
            state.DisarmReorder();
        }
        else if (holeClosed)
        {
            state.DisarmReorder();
            ArmReorder(state, incidentId, stream);
        }
    }

    /// <summary>
    /// The window ended (or the hold is full): the first hole is a gap. The held events up to the next hole leave in order; with
    /// <paramref name="untilEmpty"/> every held event leaves, a gap declared at each hole. The caller holds the stream lock.
    /// </summary>
    private async ValueTask ReleaseHeldAsync(StreamState state, Guid incidentId, string stream, bool untilEmpty, CancellationToken cancellationToken)
    {
        do
        {
            state.PruneHeld();
            if (state.Held.Count == 0)
            {
                break;
            }

            var (first, envelope) = state.Held.First();
            if (state.LastSeen is { } last && first > last + 1)
            {
                await DeclareGapAsync(state, incidentId, stream, last, first, cancellationToken).ConfigureAwait(false);
            }

            await ProcessAsync(state, envelope, first, cancellationToken).ConfigureAwait(false);
            state.Held.Remove(first);
            await ReleaseConsecutiveAsync(state, incidentId, stream, cancellationToken).ConfigureAwait(false);
        }
        while (untilEmpty);
    }

    /// <summary>Starts the reorder window unless one is running. The caller holds the stream lock.</summary>
    private void ArmReorder(StreamState state, Guid incidentId, string stream)
    {
        if (state.ReorderTimer is not null)
        {
            return;
        }

        var token = new object();
        state.ReorderToken = token;
        state.ReorderTimer = time.CreateTimer(_ => _ = ReorderTimeoutAsync(state, incidentId, stream, token), null, options.ReorderWindow, Timeout.InfiniteTimeSpan);
    }

    private async Task ReorderTimeoutAsync(StreamState state, Guid incidentId, string stream, object token)
    {
        try
        {
            await state.Lock.WaitAsync().ConfigureAwait(false);
            try
            {
                if (!ReferenceEquals(state.ReorderToken, token))
                {
                    return; // the missing events arrived, or the consumer restarted
                }

                state.DisarmReorder();
                await ReleaseHeldAsync(state, incidentId, stream, untilEmpty: false, CancellationToken.None).ConfigureAwait(false);
            }
            catch (Exception error)
            {
                LogReorderFailed(error, incidentId, stream);
            }
            finally
            {
                if (state.Held.Count > 0)
                {
                    ArmReorder(state, incidentId, stream); // a later hole, or a failed send, gets its own window
                }

                state.Lock.Release();
            }
        }
        catch (ObjectDisposedException)
        {
            // the host is stopping
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Releasing the held events of stream {Stream} of incident {IncidentId} failed; it is retried in the next window")]
    private partial void LogReorderFailed(Exception error, Guid incidentId, string stream);

    /// <summary>Forwards one event in sequence and records its sequence. The caller holds the stream lock.</summary>
    private async ValueTask ProcessAsync(StreamState state, EventEnvelope envelope, long seq, CancellationToken cancellationToken)
    {
        var hint = false;
        if (envelope.Type == ConsumedEvents.ReportsAccepted)
        {
            // Positions are batched per incident (ICD-002 section 5.1): the latest position per participation inside the window.
            AddToBatch(state, envelope.IncidentId, LiveMessageMapper.LatestPosition(envelope), seq);
        }
        else
        {
            var message = Map(envelope, seq, time.GetUtcNow());
            if (message is null)
            {
                state.AbsorbedFrom ??= seq;
            }
            else
            {
                // A message of this stream leaves after the pending batch, so messages leave in ascending sequence order (ICD-002 section 1).
                await FlushAsync(state, envelope.IncidentId, cancellationToken).ConfigureAwait(false);
                var earlier = state.AbsorbedFrom;
                await sink.SendAsync(WithFromSeq(message, earlier, seq), cancellationToken).ConfigureAwait(false);

                // A restricted message (a log entry for log.view, a subject-found alert for alerts.subjectfound.receive) reaches only some connections
                // (ICD-002 section 2.2 rule 6): the next message, which everybody gets, covers its sequence number and any earlier uncovered one,
                // so a connection that did not receive it sees no false gap.
                state.AbsorbedFrom = LiveMessageMapper.IsRecipientRestricted(message) ? earlier ?? seq : null;

                hint = LiveMessageMapper.ChangesAlertSummary(message);
            }
        }

        state.LastSeen = seq;

        // The hint of ICD-002 section 5.16 goes to every c2.view connection, after the message it follows from. It is sent once the sequence is
        // recorded, so a redelivery after a failed send does not repeat the message with a wrong fromSeq.
        if (hint)
        {
            await sink.SendAsync(LiveMessageMapper.AlertsSummaryChanged(envelope.IncidentId, time.GetUtcNow()), cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>
    /// The consumer of <paramref name="stream"/> was started or restarted: events may have been missed, so the sequence tracking starts again
    /// and every subscribed client reloads the stream (ICD-002 section 1 step 4).
    /// </summary>
    public async ValueTask OnConsumerStartedAsync(string stream, CancellationToken cancellationToken)
    {
        var subscribed = subscriptions.SubscribedIncidents();
        foreach (var incident in subscribed)
        {
            _streams.GetOrAdd((incident, stream), _ => new StreamState());
        }

        foreach (var (key, state) in _streams.Where(s => s.Key.Stream == stream).ToList())
        {
            await state.Lock.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                state.LastSeen = null;
                state.AbsorbedFrom = null;
                state.DropBatch(); // the clients reload the stream: a batch from before the restart is stale
                state.DropHeld(); // the same for events held by the reorder window
                if (subscribed.Contains(key.Incident))
                {
                    await SendResyncAsync(key.Incident, stream, cancellationToken).ConfigureAwait(false);
                }
            }
            finally
            {
                state.Lock.Release();
            }
        }

        if (stream == LiveStreams.Telemetry)
        {
            _participants.Clear();
        }
    }

    private void AddToBatch(StreamState state, Guid incidentId, ParticipantPosition? position, long seq)
    {
        if (position is null)
        {
            state.AbsorbedFrom ??= seq; // nothing to show, but the sequence is used
            return;
        }

        var batch = state.Batch ??= new PositionBatch();
        // The batch covers every sequence since the last message: absorbed events before it count as merged.
        batch.FromSeq ??= state.AbsorbedFrom ?? seq;
        batch.Seq = seq;
        state.AbsorbedFrom = null;
        if (!batch.Latest.TryGetValue(position.ParticipationId, out var current) || position.DeviceTime >= current.DeviceTime)
        {
            batch.Latest[position.ParticipationId] = position;
        }

        Arm(state, incidentId);
    }

    /// <summary>Starts the window timer of the pending batch unless one is running. The caller holds the stream lock.</summary>
    private void Arm(StreamState state, Guid incidentId)
    {
        if (state.Timer is not null)
        {
            return;
        }

        // The callback knows which arming it belongs to: a callback that was waiting for the lock while a forced flush ended its
        // window must not flush the next batch early (at most one message per window).
        var token = new object();
        state.TimerToken = token;
        state.Timer = time.CreateTimer(_ => _ = FlushOnTimerAsync(state, incidentId, token), null, options.PositionBatchWindow, Timeout.InfiniteTimeSpan);
    }

    private async Task FlushOnTimerAsync(StreamState state, Guid incidentId, object token)
    {
        try
        {
            await state.Lock.WaitAsync().ConfigureAwait(false);
            try
            {
                if (!ReferenceEquals(state.TimerToken, token))
                {
                    return; // this window ended already (forced flush, restart)
                }

                await FlushAsync(state, incidentId, CancellationToken.None).ConfigureAwait(false);
            }
            catch (Exception error)
            {
                LogFlushFailed(error, incidentId);
                if (state.Batch is not null && ReferenceEquals(state.TimerToken, token))
                {
                    state.DisarmTimer();
                    Arm(state, incidentId); // the batch is kept and retried in the next window
                }
            }
            finally
            {
                state.Lock.Release();
            }
        }
        catch (ObjectDisposedException)
        {
            // the host is stopping
        }
    }

    /// <summary>Sends the pending position batch, if any. The caller holds the stream lock.</summary>
    private async ValueTask FlushAsync(StreamState state, Guid incidentId, CancellationToken cancellationToken)
    {
        if (state.Batch is not { } batch)
        {
            return;
        }

        var message = new LiveMessagePositions
        {
            IncidentId = incidentId,
            Seq = batch.Seq,
            FromSeq = batch.FromSeq < batch.Seq ? batch.FromSeq : null,
            Time = time.GetUtcNow(),
            Data = new PositionsData { Items = [.. batch.Latest.Values] },
        };
        await sink.SendAsync(message, cancellationToken).ConfigureAwait(false);
        // After the send: a failed send keeps the batch and its running (or re-armed) timer for the next window.
        state.DisarmTimer();
        state.Batch = null;
    }

    public void Dispose()
    {
        foreach (var state in _streams.Values)
        {
            state.DropBatch();
            state.DropHeld();
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Sending the position batch of incident {IncidentId} failed; it is retried in the next window")]
    private partial void LogFlushFailed(Exception error, Guid incidentId);

    private AnyLiveMessage? Map(EventEnvelope envelope, long seq, DateTimeOffset now)
    {
        switch (envelope.Type)
        {
            case ConsumedEvents.CommStatusChanged:
                {
                    var data = LiveMessageMapper.CommStatus(envelope);
                    var participant = _participants.GetOrAdd((envelope.IncidentId, data.ParticipationId), _ => new ParticipantState());
                    lock (participant)
                    {
                        participant.CommStatus = data.CommStatus;
                        participant.LastDataReceivedAt = data.LastDataReceivedAt;
                        return LiveMessageMapper.CommStatus(envelope.IncidentId, seq, now, data.ParticipationId, data.CommStatus, data.LastDataReceivedAt, participant.Flags());
                    }
                }

            case ConsumedEvents.SourceFlagged:
                {
                    // The flags travel on the comm-status message (ICD-002 section 5.2). Without a known status there is nothing to attach them to:
                    // the event is absorbed, and the snapshot carries the flags.
                    var data = LiveMessageMapper.SourceFlag(envelope);
                    var participant = _participants.GetOrAdd((envelope.IncidentId, data.ParticipationId), _ => new ParticipantState());
                    lock (participant)
                    {
                        participant.SetFlag(data.Flag, data.Active);
                        return participant is { CommStatus: { } status, LastDataReceivedAt: { } lastData }
                            ? LiveMessageMapper.CommStatus(envelope.IncidentId, seq, now, data.ParticipationId, status, lastData, participant.Flags())
                            : null;
                    }
                }

            case ConsumedEvents.IncidentUpdated:
                return LiveMessageMapper.IncidentUpdated(envelope, seq, now);

            case ConsumedEvents.ParticipationUpserted:
                return LiveMessageMapper.ParticipantUpserted(envelope, seq, now);

            case ConsumedEvents.SubjectUpserted:
                return LiveMessageMapper.SubjectUpdated(envelope, seq, now);

            case ConsumedEvents.ReferencePointUpserted:
                return LiveMessageMapper.ReferencePointUpserted(envelope, seq, now);

            case ConsumedEvents.LogEntryAppended:
                return LiveMessageMapper.LogEntryAdded(envelope, seq, now);

            case ConsumedEvents.TeamUpserted:
                return LiveMessageMapper.TeamUpserted(envelope, seq, now);

            case ConsumedEvents.TaskUpserted:
                return LiveMessageMapper.TaskUpserted(envelope, seq, now);

            case ConsumedEvents.AlertUpserted:
                return LiveMessageMapper.AlertUpserted(envelope, seq, now);

            case ConsumedEvents.BroadcastUpserted:
                return LiveMessageMapper.BroadcastUpserted(envelope, seq, now);

            // Coverage messages are not batched: the cycle of `coverage` already sends at most one per second per incident (ADR-0018 rule 13).
            case ConsumedEvents.CoverageUpdated:
                return LiveMessageMapper.CoverageUpdated(envelope, seq, now);

            case ConsumedEvents.CoverageGapsUpdated:
                return LiveMessageMapper.CoverageGaps(envelope, seq, now);

            default:
                return null;
        }
    }

    private static AnyLiveMessage WithFromSeq(AnyLiveMessage message, long? absorbedFrom, long seq) =>
        absorbedFrom is { } from && from < seq
            ? message switch
            {
                LiveMessagePositions m => m with { FromSeq = from },
                LiveMessageCommStatus m => m with { FromSeq = from },
                LiveMessageIncidentUpdated m => m with { FromSeq = from },
                LiveMessageParticipantUpserted m => m with { FromSeq = from },
                LiveMessageCoverageUpdated m => m with { FromSeq = from },
                LiveMessageCoverageGaps m => m with { FromSeq = from },
                LiveMessageSubjectUpdated m => m with { FromSeq = from },
                LiveMessageReferencePointUpserted m => m with { FromSeq = from },
                LiveMessageLogEntryAdded m => m with { FromSeq = from },
                LiveMessageTeamUpserted m => m with { FromSeq = from },
                LiveMessageTaskUpserted m => m with { FromSeq = from },
                LiveMessageAlertUpserted m => m with { FromSeq = from },
                LiveMessageBroadcastUpserted m => m with { FromSeq = from },
                _ => message,
            }
            : message;

    private ValueTask SendResyncAsync(Guid incidentId, string stream, CancellationToken cancellationToken) =>
        sink.SendAsync(LiveMessageMapper.Resync(incidentId, stream, ResyncReasons.GapDetected, time.GetUtcNow()), cancellationToken);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Event {EventType} {EventId} has no stream sequence and is not forwarded")]
    private partial void LogMissingSequence(string eventType, Guid eventId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Gap on stream {Stream} of incident {IncidentId}: last {Last}, received {Received}; clients resync")]
    private partial void LogGap(Guid incidentId, string stream, long last, long received);

    private sealed class StreamState
    {
        public SemaphoreSlim Lock { get; } = new(1, 1);

        public long LastSeenValue = -1;

        public long? LastSeen
        {
            get => Volatile.Read(ref LastSeenValue) is var v && v >= 0 ? v : null;
            set => Volatile.Write(ref LastSeenValue, value ?? -1);
        }

        public long? AbsorbedFrom { get; set; }

        public PositionBatch? Batch { get; set; }

        public ITimer? Timer { get; set; }

        public object? TimerToken { get; set; }

        public void DisarmTimer()
        {
            Timer?.Dispose();
            Timer = null;
            TimerToken = null;
        }

        public void DropBatch()
        {
            DisarmTimer();
            Batch = null;
        }

        /// <summary>Events after a skipped sequence, by sequence, waiting for the reorder window (only touched under <see cref="Lock"/>).</summary>
        public SortedDictionary<long, EventEnvelope> Held { get; } = [];

        public ITimer? ReorderTimer { get; set; }

        public object? ReorderToken { get; set; }

        public void DisarmReorder()
        {
            ReorderTimer?.Dispose();
            ReorderTimer = null;
            ReorderToken = null;
        }

        /// <summary>Drops held events at or below the last sequence (one processed before a later send of its step failed).</summary>
        public void PruneHeld()
        {
            while (Held.Count > 0 && LastSeen is { } last && Held.First().Key <= last)
            {
                Held.Remove(Held.First().Key);
            }
        }

        public void DropHeld()
        {
            DisarmReorder();
            Held.Clear();
        }
    }

    private sealed class PositionBatch
    {
        public Dictionary<Guid, ParticipantPosition> Latest { get; } = [];

        public long? FromSeq { get; set; }

        public long Seq { get; set; }
    }

    private sealed class ParticipantState
    {
        private readonly SortedSet<string> _flags = new(StringComparer.Ordinal);

        public string? CommStatus { get; set; }

        public DateTimeOffset? LastDataReceivedAt { get; set; }

        public void SetFlag(string flag, bool active)
        {
            if (active)
            {
                _flags.Add(flag);
            }
            else
            {
                _flags.Remove(flag);
            }
        }

        public IReadOnlyList<string> Flags() => [.. _flags];
    }
}
