// A C2 client that follows ICD-002 section 1 and the recovery rules of section 1.1 without a browser: subscribe, buffer per stream, load
// the snapshots, apply messages in sequence (`fromSeq` aware), resync on a gap or `stream.resync-required.v1` (one resync per stream at a
// time), give up on a stream after 3 consecutive resyncs that still end in a gap (`failed`, retried with backoff), and retry the hub
// connection and the snapshots with exponential backoff (1 s doubling, 30 s cap, +-20 %, reset on success).
// It stands in for the HubFeed of apps/c2-web, which has its own unit tests; this one proves the server side of the contract.
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import { api, edgeUrl, principal, sleep } from '@sar/demo/client';

const STREAMS = ['telemetry', 'operations'];

const backoff = (attempt) => Math.min(1000 * 2 ** attempt, 30_000) * (0.8 + Math.random() * 0.4);

export class C2Client {
  constructor(incidentId) {
    this.incidentId = incidentId;
    this.streams = Object.fromEntries(
      STREAMS.map((name) => [
        name,
        {
          lastSeq: 0,
          ready: false,
          queue: [],
          resyncing: false,
          again: false,
          consecutive: 0,
          failed: false,
        },
      ]),
    );
    /** participationId -> { position, appliedAt (snapshot or live), liveAt (live messages only) } */
    this.participants = new Map();
    this.log = []; // [time, event] for diagnostics
    this.resyncs = 0;
    this.gaps = 0;
    this.connects = 0;
    this.connected = false;
    this._stopped = false;
  }

  async start() {
    await this._connect();
  }

  async stop() {
    this._stopped = true;
    await this.connection?.stop();
  }

  note(event) {
    this.log.push([new Date().toISOString(), event]);
  }

  async _connect() {
    for (let attempt = 0; !this._stopped; attempt++) {
      const connection = new HubConnectionBuilder()
        .withUrl(`${edgeUrl}/hubs/c2`, { accessTokenFactory: () => `dev:${principal}` })
        .configureLogging(LogLevel.None)
        .build();
      try {
        for (const stream of STREAMS) this.streams[stream].ready = false; // buffer from now on (step 1)
        connection.on('onMessage', (message) => this._onMessage(message));
        await connection.start();
        await connection.invoke('subscribeIncident', this.incidentId);
        connection.onclose(() => {
          if (this.connection !== connection) return;
          this.connected = false;
          this.note('hub closed');
          if (!this._stopped) void this._connect();
        });
        this.connection = connection;
        this.connected = true;
        this.connects += 1;
        this.note('hub connected and subscribed');
        await Promise.all(STREAMS.map((stream) => this._resync(stream)));
        return;
      } catch (error) {
        await connection.stop().catch(() => undefined); // no half-open connection is left behind
        this.note(`connect failed: ${error.message}`.slice(0, 100));
        await sleep(backoff(attempt));
      }
    }
  }

  /** One resync per stream at a time; a request that arrives meanwhile runs once more afterwards. */
  async _resync(stream) {
    const state = this.streams[stream];
    if (state.resyncing) {
      state.again = true;
      return;
    }
    state.resyncing = true;
    try {
      do {
        state.again = false;
        state.ready = false;
        this.resyncs += 1;
        state.consecutive += 1;
        if (state.consecutive > 3) {
          state.failed = true; // ICD-002 section 1.1 rule 1; rule 2: retried with backoff
          this.note(`${stream} failed after 3 resyncs`);
          await sleep(backoff(state.consecutive - 4));
        }
        await this._loadSnapshot(stream);
      } while (state.again && !this._stopped);
    } finally {
      state.resyncing = false;
    }
  }

  async _loadSnapshot(stream) {
    const state = this.streams[stream];
    for (let attempt = 0; !this._stopped; attempt++) {
      try {
        const snapshot = await api('GET', `/v1/c2/incidents/${this.incidentId}/${stream}-snapshot`);
        for (const item of snapshot.participants) {
          if (stream === 'telemetry' && item.position)
            this._setPosition(item.participationId, item.position, false);
          else this._touch(item.participationId);
        }
        state.lastSeq = snapshot.asOfSeq;
        // Step 3: apply the buffered messages with seq > asOfSeq, in order (duplicates and older ones are skipped by `_apply`).
        const queued = state.queue.splice(0).sort((a, b) => a.seq - b.seq);
        state.ready = true;
        for (const message of queued) this._apply(message);
        return;
      } catch (error) {
        this.note(`snapshot of ${stream} failed: ${error.message}`.slice(0, 100));
        await sleep(backoff(attempt));
      }
    }
  }

  _onMessage(message) {
    if (message.type === 'stream.resync-required.v1') {
      this.note(`resync required: ${message.data.stream} ${message.data.reasonCode}`);
      if (this.streams[message.data.stream]) void this._resync(message.data.stream);
      return;
    }
    const state = this.streams[message.stream];
    if (!state) return;
    if (state.ready) this._apply(message);
    else state.queue.push(message);
  }

  _apply(message) {
    const state = this.streams[message.stream];
    if (message.seq === undefined || message.seq <= state.lastSeq) return; // a duplicate
    const first = message.fromSeq ?? message.seq;
    if (first > state.lastSeq + 1) {
      this.gaps += 1;
      this.note(
        `gap on ${message.stream}: last ${state.lastSeq}, message ${first}..${message.seq}`,
      );
      state.ready = false;
      state.queue.push(message);
      void this._resync(message.stream);
      return;
    }
    state.lastSeq = message.seq;
    state.consecutive = 0; // an applied message ends a resync streak
    state.failed = false;
    if (message.type === 'participant.positions.v1') {
      for (const item of message.data.items) this._setPosition(item.participationId, item, true);
    } else if (message.type === 'participant.upserted.v1') {
      this._touch(message.data.participationId);
    }
  }

  _setPosition(participationId, position, live) {
    const current = this.participants.get(participationId);
    if (
      current?.position &&
      Date.parse(current.position.deviceTime) > Date.parse(position.deviceTime)
    )
      return; // latest by deviceTime
    this.participants.set(participationId, {
      position,
      appliedAt: Date.now(),
      liveAt: live ? Date.now() : (current?.liveAt ?? 0),
    });
  }

  _touch(participationId) {
    if (!this.participants.has(participationId))
      this.participants.set(participationId, { position: undefined, appliedAt: 0, liveAt: 0 });
  }

  /** Every given participation got a position from a live message after `sinceMs` (local time): data is flowing, not just a snapshot. */
  freshSince(participationIds, sinceMs) {
    return participationIds.every((id) => (this.participants.get(id)?.liveAt ?? 0) > sinceMs);
  }

  /** The participations the client shows (with a position). */
  shown() {
    return [...this.participants].filter(([, v]) => v.position).map(([id]) => id);
  }
}
