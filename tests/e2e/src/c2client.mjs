// A C2 client that follows ICD-002 sections 1 and 1.1 without a browser: subscribe, buffer, load the snapshots, apply messages in
// sequence, resync on a gap or `stream.resync-required.v1`, and reconnect with exponential backoff (1 s doubling, 30 s cap, +-20 %).
// It stands in for the HubFeed of apps/c2-web, which has its own unit tests; this one proves the server side of the contract.
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import { api, edgeUrl, principal, sleep } from '@sar/demo/client';

const STREAMS = ['telemetry', 'operations'];

export class C2Client {
  constructor(incidentId) {
    this.incidentId = incidentId;
    this.streams = {
      telemetry: { lastSeq: 0, ready: false },
      operations: { lastSeq: 0, ready: false },
    };
    /** participationId -> { position, appliedAt } */
    this.participants = new Map();
    this.log = []; // [time, event] for diagnostics
    this.resyncs = 0;
    this.gaps = 0;
    this.connects = 0;
    this.connected = false;
    this._queue = [];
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
    let delay = 0;
    while (!this._stopped) {
      try {
        const connection = new HubConnectionBuilder()
          .withUrl(`${edgeUrl}/hubs/c2`, { accessTokenFactory: () => `dev:${principal}` })
          .configureLogging(LogLevel.None)
          .build();
        connection.on('onMessage', (message) => this._onMessage(message));
        connection.onclose(() => {
          this.connected = false;
          this.note('hub closed');
          if (!this._stopped) void this._connect();
        });
        await connection.start();
        await connection.invoke('subscribeIncident', this.incidentId);
        this.connection = connection;
        this.connected = true;
        this.connects += 1;
        this.note('hub connected and subscribed');
        for (const stream of STREAMS) this.streams[stream].ready = false;
        await Promise.all(STREAMS.map((stream) => this._resync(stream)));
        return;
      } catch (error) {
        this.note(`connect failed: ${error.message}`.slice(0, 100));
        delay = Math.min(Math.max(delay * 2, 1000), 30_000);
        await sleep(delay * (0.8 + Math.random() * 0.4));
      }
    }
  }

  async _resync(stream) {
    this.resyncs += 1;
    const state = this.streams[stream];
    state.ready = false;
    try {
      const snapshot = await api('GET', `/v1/c2/incidents/${this.incidentId}/${stream}-snapshot`);
      if (stream === 'telemetry') {
        for (const item of snapshot.participants) {
          if (item.position) this._setPosition(item.participationId, item.position);
        }
      } else {
        for (const item of snapshot.participants) this._touch(item.participationId);
      }
      state.lastSeq = snapshot.asOfSeq;
      state.ready = true;
      const queued = this._queue.splice(0).filter((m) => m.stream === stream);
      for (const message of queued) this._apply(message);
      this._queue.length = 0;
    } catch (error) {
      this.note(`snapshot of ${stream} failed: ${error.message}`.slice(0, 100));
      await sleep(1000);
      if (!this._stopped) await this._resync(stream);
    }
  }

  _onMessage(message) {
    if (message.type === 'stream.resync-required.v1') {
      this.note(`resync required: ${message.data.stream} ${message.data.reasonCode}`);
      if (STREAMS.includes(message.data.stream)) void this._resync(message.data.stream);
      return;
    }
    const state = this.streams[message.stream];
    if (!state) return;
    if (!state.ready) {
      this._queue.push(message);
      return;
    }
    this._apply(message);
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
      void this._resync(message.stream);
      return;
    }
    state.lastSeq = message.seq;
    if (message.type === 'participant.positions.v1') {
      for (const item of message.data.items) this._setPosition(item.participationId, item);
    } else if (message.type === 'participant.upserted.v1') {
      this._touch(message.data.participationId);
    }
  }

  _setPosition(participationId, position) {
    const current = this.participants.get(participationId);
    if (
      current?.position &&
      Date.parse(current.position.deviceTime) > Date.parse(position.deviceTime)
    )
      return; // latest by deviceTime
    this.participants.set(participationId, { position, appliedAt: Date.now() });
  }

  _touch(participationId) {
    if (!this.participants.has(participationId))
      this.participants.set(participationId, { position: undefined, appliedAt: 0 });
  }

  /** Every given participation has a position that reached this client after `sinceMs` (local time). */
  freshSince(participationIds, sinceMs) {
    return participationIds.every((id) => (this.participants.get(id)?.appliedAt ?? 0) > sinceMs);
  }

  /** The participations the client shows (with a position). */
  shown() {
    return [...this.participants].filter(([, v]) => v.position).map(([id]) => id);
  }
}
