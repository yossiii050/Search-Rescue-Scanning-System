using Sar.Contracts;

namespace Sar.Simulator.Core;

/// <summary>What a simulated searcher needs of a downlink message: its place in the recipient's sequence, its id, and whether it asks for a user acknowledgement.</summary>
public readonly record struct DownlinkMessageInfo(long RecipientSeq, Guid MessageId, bool RequiresAck, string Type);

/// <summary>
/// The downlink of one simulated participation (ICD-001 section 4, ADR-0025): messages arrive by push, piggybacked on a batch response, or by pull, in any
/// mix and possibly twice; each one is processed once, by <c>recipientSeq</c>. The contiguous prefix of the sequence that was processed is what the searcher acknowledges
/// as delivered (<c>throughSeq</c>).
/// </summary>
public sealed class DownlinkInbox
{
    private readonly Lock _gate = new();
    private readonly SortedDictionary<long, (DownlinkMessage Message, DownlinkMessageInfo Info)> _held = [];
    private readonly List<(DownlinkMessage Message, DownlinkMessageInfo Info)> _ready = [];
    private long _through;
    private long _drainedThrough;

    /// <summary>The highest <c>recipientSeq</c> such that every message up to it was received and released in order.</summary>
    public long ThroughSeq
    {
        get { lock (_gate) { return _through; } }
    }

    /// <summary>The highest sequence number handed out by <see cref="Drain"/>: what a delivery acknowledgement may state, because those messages were processed.</summary>
    public long DrainedThroughSeq
    {
        get { lock (_gate) { return _drainedThrough; } }
    }

    /// <summary>Reads the sequence number, the id and the acknowledgement flag of any downlink message; null for a message of an unknown kind.</summary>
    public static DownlinkMessageInfo? Describe(DownlinkMessage message) => message switch
    {
        DownlinkAlert m => new(m.RecipientSeq, m.MessageId, m.RequiresAck, "alert"),
        DownlinkCriticalBroadcast m => new(m.RecipientSeq, m.MessageId, m.RequiresAck, "critical-broadcast"),
        DownlinkFieldNotification m => new(m.RecipientSeq, m.MessageId, m.RequiresAck, "field-notification"),
        DownlinkCheckOutConfirmed m => new(m.RecipientSeq, m.MessageId, m.RequiresAck, "check-out-confirmed"),
        DownlinkIncidentDisconnect m => new(m.RecipientSeq, m.MessageId, m.RequiresAck, "incident-disconnect"),
        DownlinkParticipationRemoved m => new(m.RecipientSeq, m.MessageId, m.RequiresAck, "participation-removed"),
        DownlinkPriorityEventResolved m => new(m.RecipientSeq, m.MessageId, m.RequiresAck, "priority-event-resolved"),
        DownlinkPurgeIncidentData m => new(m.RecipientSeq, m.MessageId, m.RequiresAck, "purge-incident-data"),
        DownlinkUserBlocked m => new(m.RecipientSeq, m.MessageId, m.RequiresAck, "user-blocked"),
        _ => null,
    };

    /// <summary>
    /// Takes messages from any channel. A message with a gap before it (a push of 5 while the participation is at 3) is held back until the gap is filled
    /// by a pull, so messages are processed in order (ICD-001 section 4.2). Returns how many were new.
    /// </summary>
    public int Accept(IEnumerable<DownlinkMessage> messages)
    {
        ArgumentNullException.ThrowIfNull(messages);
        var added = 0;
        lock (_gate)
        {
            foreach (var message in messages)
            {
                if (Describe(message) is not { } info || info.RecipientSeq <= _through || _held.ContainsKey(info.RecipientSeq))
                {
                    continue; // a message of an unknown kind (no sequence number to place it), or one seen already
                }

                _held[info.RecipientSeq] = (message, info);
                added++;
            }

            while (_held.Remove(_through + 1, out var next))
            {
                _ready.Add(next);
                _through++;
            }
        }

        return added;
    }

    /// <summary>True when a message arrived with a gap before it, so a pull is due.</summary>
    public bool HasGap
    {
        get { lock (_gate) { return _held.Count > 0; } }
    }

    /// <summary>The new messages in ascending sequence order, each returned once.</summary>
    public IReadOnlyList<(DownlinkMessage Message, DownlinkMessageInfo Info)> Drain()
    {
        lock (_gate)
        {
            var taken = _ready.ToList();
            _ready.Clear();
            _drainedThrough = _through;
            return taken;
        }
    }
}
