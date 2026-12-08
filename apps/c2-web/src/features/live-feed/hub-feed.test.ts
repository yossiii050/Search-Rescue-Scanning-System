import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ApiError, createApiClient, type FetchLike } from '@sar/api-client';
import {
  validateCoverageSnapshot,
  validateLiveMessage,
  validateOperationsSnapshot,
  validateTelemetrySnapshot,
  validatorFor,
  type AnyLiveMessage,
  type CoverageSnapshot,
  type OperationsSnapshot,
  type Problem,
  type SubscribeIncidentResult,
  type TelemetrySnapshot,
} from '@sar/contracts';
import { describe, expect, test } from 'vitest';
import { createManualClock } from '../../test/manual-clock';
import { HubFeed } from './hub-feed';
import recordedTraffic from './recorded-hub-traffic.fixture.json';
import type { HubConnectionLike } from './signalr-connection';

const validateSubscribeResult = validatorFor<SubscribeIncidentResult>(
  'c2',
  'SubscribeIncidentResult',
);
const validateProblem = validatorFor<Problem>('common', 'Problem');

const INCIDENT_ID = recordedTraffic.incidentId;
const P1 = '22222222-2222-4222-8222-222222222201';
const P2 = '22222222-2222-4222-8222-222222222202';

/** Flush pending promise microtasks deterministically without real timers. */
async function flushMicrotasks(turns = 8): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

class FakeHubServer {
  online = true;
  subscribeCalls: string[] = [];
  unsubscribeCalls: string[] = [];
  subscribeResult: SubscribeIncidentResult = recordedTraffic.subscribeResult;
  onStartHook?: () => void;
  onSubscribeHook?: () => void;

  private activeHandlers = new Set<(...args: unknown[]) => void>();
  private activeCloseCallbacks = new Set<(error?: Error) => void>();

  createConnection = (): HubConnectionLike => {
    const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
    const closeCallbacks = new Set<(error?: Error) => void>();
    let started = false;

    return {
      start: async () => {
        this.onStartHook?.();
        if (!this.online) throw new Error('Gateway unavailable');
        started = true;
        for (const cb of closeCallbacks) this.activeCloseCallbacks.add(cb);
        for (const h of handlers.get('onMessage') ?? []) this.activeHandlers.add(h);
      },
      stop: async () => {
        started = false;
        for (const cb of closeCallbacks) this.activeCloseCallbacks.delete(cb);
        for (const h of handlers.get('onMessage') ?? []) this.activeHandlers.delete(h);
      },
      invoke: async <T = unknown>(methodName: string, ...args: unknown[]): Promise<T> => {
        if (!this.online || !started) throw new Error('Connection closed');
        if (methodName === 'subscribeIncident') {
          this.subscribeCalls.push(String(args[0]));
          this.onSubscribeHook?.();
          return this.subscribeResult as T;
        }
        if (methodName === 'unsubscribeIncident') {
          this.unsubscribeCalls.push(String(args[0]));
          return undefined as T;
        }
        throw new Error(`Unknown hub method ${methodName}`);
      },
      on: (methodName, handler) => {
        const set = handlers.get(methodName) ?? new Set();
        set.add(handler);
        handlers.set(methodName, set);
        if (started && methodName === 'onMessage') this.activeHandlers.add(handler);
      },
      off: (methodName, handler) => {
        handlers.get(methodName)?.delete(handler);
        if (methodName === 'onMessage') this.activeHandlers.delete(handler);
      },
      onclose: (cb) => {
        closeCallbacks.add(cb);
        if (started) this.activeCloseCallbacks.add(cb);
      },
    };
  };

  pushMessage(message: unknown): void {
    for (const handler of [...this.activeHandlers]) handler(message);
  }

  dropConnection(error = new Error('Gateway restarted')): void {
    const cbs = [...this.activeCloseCallbacks];
    this.activeCloseCallbacks.clear();
    this.activeHandlers.clear();
    for (const cb of cbs) cb(error);
  }
}

interface SnapshotStub {
  telemetry: () => TelemetrySnapshot;
  operations: () => OperationsSnapshot;
  coverage: () => CoverageSnapshot;
  telemetryCalls: number;
  operationsCalls: number;
  coverageCalls: number;
  telemetryOnline: boolean;
  operationsOnline: boolean;
  coverageOnline: boolean;
  coverageUnavailable: boolean;
  fetch: FetchLike;
}

function createSnapshotStub(
  initialTelemetry: TelemetrySnapshot = recordedTraffic.snapshots.telemetry,
  initialOperations: OperationsSnapshot = recordedTraffic.snapshots
    .operations as unknown as OperationsSnapshot,
  initialCoverage: CoverageSnapshot = recordedTraffic.snapshots
    .coverage as unknown as CoverageSnapshot,
): SnapshotStub {
  const stub: SnapshotStub = {
    telemetry: () => initialTelemetry,
    operations: () => initialOperations,
    coverage: () => initialCoverage,
    telemetryCalls: 0,
    operationsCalls: 0,
    coverageCalls: 0,
    telemetryOnline: true,
    operationsOnline: true,
    coverageOnline: true,
    coverageUnavailable: false,
    fetch: async (url) => {
      if (url.endsWith('/telemetry-snapshot')) {
        stub.telemetryCalls += 1;
        if (!stub.telemetryOnline) {
          return new Response(
            JSON.stringify({ type: 'about:blank', status: 503, reasonCode: 'service.unavailable' }),
            { status: 503, headers: { 'Content-Type': 'application/problem+json' } },
          );
        }
        return new Response(JSON.stringify(stub.telemetry()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/operations-snapshot')) {
        stub.operationsCalls += 1;
        if (!stub.operationsOnline) {
          return new Response(
            JSON.stringify({ type: 'about:blank', status: 503, reasonCode: 'service.unavailable' }),
            { status: 503, headers: { 'Content-Type': 'application/problem+json' } },
          );
        }
        return new Response(JSON.stringify(stub.operations()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/coverage-snapshot')) {
        stub.coverageCalls += 1;
        if (stub.coverageUnavailable) {
          return new Response(JSON.stringify(recordedTraffic.coverageUnavailableProblem), {
            status: 503,
            headers: { 'Content-Type': 'application/problem+json' },
          });
        }
        if (!stub.coverageOnline) {
          return new Response(
            JSON.stringify({ type: 'about:blank', status: 503, reasonCode: 'service.unavailable' }),
            { status: 503, headers: { 'Content-Type': 'application/problem+json' } },
          );
        }
        return new Response(JSON.stringify(stub.coverage()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 404 });
    },
  };
  return stub;
}

describe('HubFeed contract tests against recorded hub traffic and S3-01 examples (S2-19 AC 1, S3-11 AC 1)', () => {
  test('every recorded hub traffic fixture and contract example validates with @sar/contracts', () => {
    expect(validateSubscribeResult(recordedTraffic.subscribeResult).ok).toBe(true);
    expect(validateProblem(recordedTraffic.coverageUnavailableProblem).ok).toBe(true);
    expect(validateTelemetrySnapshot(recordedTraffic.snapshots.telemetry).ok).toBe(true);
    expect(validateOperationsSnapshot(recordedTraffic.snapshots.operations).ok).toBe(true);
    expect(validateCoverageSnapshot(recordedTraffic.snapshots.coverage).ok).toBe(true);
    for (const message of recordedTraffic.messages) {
      expect(validateLiveMessage(message).ok).toBe(true);
    }

    const examplesDir = resolve(process.cwd(), '..', '..', 'contracts', 'examples');
    const readExample = (name: string): unknown =>
      JSON.parse(readFileSync(resolve(examplesDir, name), 'utf8'));
    expect(validateTelemetrySnapshot(readExample('c2.TelemetrySnapshot.example.json')).ok).toBe(
      true,
    );
    expect(validateOperationsSnapshot(readExample('c2.OperationsSnapshot.example.json')).ok).toBe(
      true,
    );
    expect(validateCoverageSnapshot(readExample('c2.CoverageSnapshot.with-gaps.json')).ok).toBe(
      true,
    );
    expect(validateLiveMessage(readExample('c2.AnyLiveMessage.coverage-updated.json')).ok).toBe(
      true,
    );
    expect(validateLiveMessage(readExample('c2.AnyLiveMessage.coverage-gaps.json')).ok).toBe(true);
    expect(
      validateOperationsSnapshot(readExample('c2.OperationsSnapshot.with-teams-and-tasks.json')).ok,
    ).toBe(true);
    expect(validateLiveMessage(readExample('c2.AnyLiveMessage.team-upserted.json')).ok).toBe(true);
    expect(validateLiveMessage(readExample('c2.AnyLiveMessage.task-upserted.json')).ok).toBe(true);
  });

  test('delivers team, task, alert and broadcast upserts on the operations stream (S6-22 AC 2, OQ-156)', async () => {
    const examplesDir = resolve(process.cwd(), '..', '..', 'contracts', 'examples');
    const readExample = <T>(name: string): T =>
      JSON.parse(readFileSync(resolve(examplesDir, name), 'utf8')) as T;
    const opsWithTeamsAndTasks = readExample<OperationsSnapshot>(
      'c2.OperationsSnapshot.with-teams-and-tasks.json',
    );
    const teamMsg = readExample<AnyLiveMessage>('c2.AnyLiveMessage.team-upserted.json');
    const taskMsg = readExample<AnyLiveMessage>('c2.AnyLiveMessage.task-upserted.json');

    const incidentId = opsWithTeamsAndTasks.incident.incidentId;
    const clock = createManualClock(Date.parse('2026-11-28T09:00:05.000Z'));
    const hub = new FakeHubServer();
    const snapshots = createSnapshotStub(recordedTraffic.snapshots.telemetry, opsWithTeamsAndTasks);
    const apiClient = createApiClient({ baseUrl: 'https://edge.test', fetch: snapshots.fetch });
    const feed = new HubFeed({
      incidentId,
      apiBaseUrl: 'https://edge.test',
      hubUrl: 'https://edge.test/hubs/c2',
      clock,
      apiClient,
      createConnection: hub.createConnection,
    });

    const received: AnyLiveMessage[] = [];
    const unsubscribe = feed.subscribe((msg) => received.push(msg));
    await flushMicrotasks();

    const opsSnap = await feed.loadSnapshot('operations');
    expect(opsSnap.stream).toBe('operations');
    if (opsSnap.stream === 'operations') {
      expect(opsSnap.snapshot.teams).toHaveLength(1);
      expect(opsSnap.snapshot.tasks).toHaveLength(1);
    }

    hub.pushMessage({ ...teamMsg, incidentId, seq: opsWithTeamsAndTasks.asOfSeq + 1 });
    hub.pushMessage({ ...taskMsg, incidentId, seq: opsWithTeamsAndTasks.asOfSeq + 2 });

    expect(received.map((m) => m.type)).toEqual(['team.upserted.v1', 'task.upserted.v1']);

    // OQ-156: alerts and broadcasts are delivered live, not only through a snapshot reload.
    const alertMsg = readExample<AnyLiveMessage>('c2.AnyLiveMessage.alert-upserted.json');
    const broadcastMsg = readExample<AnyLiveMessage>('c2.AnyLiveMessage.broadcast-upserted.json');
    hub.pushMessage({ ...alertMsg, incidentId, seq: opsWithTeamsAndTasks.asOfSeq + 3 });
    hub.pushMessage({ ...broadcastMsg, incidentId, seq: opsWithTeamsAndTasks.asOfSeq + 4 });

    expect(received.map((m) => [m.type, m.seq])).toEqual([
      ['team.upserted.v1', opsWithTeamsAndTasks.asOfSeq + 1],
      ['task.upserted.v1', opsWithTeamsAndTasks.asOfSeq + 2],
      ['alert.upserted.v1', opsWithTeamsAndTasks.asOfSeq + 3],
      ['broadcast.upserted.v1', opsWithTeamsAndTasks.asOfSeq + 4],
    ]);
    unsubscribe();
  });

  test('loads telemetry, operations, and coverage snapshots via @sar/api-client and processes recorded hub traffic', async () => {
    const clock = createManualClock(Date.parse('2026-11-25T10:00:05.000Z'));
    const hub = new FakeHubServer();
    const snapshots = createSnapshotStub();
    const apiClient = createApiClient({ baseUrl: 'https://edge.test', fetch: snapshots.fetch });

    const feed = new HubFeed({
      incidentId: INCIDENT_ID,
      apiBaseUrl: 'https://edge.test',
      hubUrl: 'https://edge.test/hubs/c2',
      clock,
      apiClient,
      createConnection: hub.createConnection,
    });

    const info = await feed.describe();
    expect(info.incidentId).toBe(INCIDENT_ID);
    expect(info.streams).toEqual(['telemetry', 'operations', 'coverage']);

    const received: AnyLiveMessage[] = [];
    const unsubscribe = feed.subscribe((msg) => received.push(msg));
    await flushMicrotasks();

    expect(hub.subscribeCalls).toEqual([INCIDENT_ID]);
    expect(feed.getHealth().connection).toBe('connected');
    // ICD-002 v0.4 §2: subscribeIncident returning coverage: 0 is informational and does NOT mark coverage unavailable.
    expect(feed.getHealth().streams.coverage).toBe('idle');

    const telSnap = await feed.loadSnapshot('telemetry');
    const opsSnap = await feed.loadSnapshot('operations');
    const covSnap = await feed.loadSnapshot('coverage');
    expect(telSnap.stream).toBe('telemetry');
    expect(opsSnap.stream).toBe('operations');
    expect(covSnap.stream).toBe('coverage');
    expect(feed.getHealth().streams.telemetry).toBe('live');
    expect(feed.getHealth().streams.operations).toBe('live');
    expect(feed.getHealth().streams.coverage).toBe('live');

    // Replay recorded live messages: telemetry (fromSeq 3..5, seq 6), operations (seq 2, 3), coverage (seq 5, 6).
    for (const msg of [
      recordedTraffic.messages[0],
      recordedTraffic.messages[1],
      recordedTraffic.messages[2],
      recordedTraffic.messages[3],
      recordedTraffic.messages[5],
      recordedTraffic.messages[6],
    ]) {
      hub.pushMessage(msg);
    }

    // No false gap triggered by fromSeq 3..5 or coverage messages!
    expect(snapshots.telemetryCalls).toBe(1);
    expect(snapshots.operationsCalls).toBe(1);
    expect(snapshots.coverageCalls).toBe(1);
    expect(received.map((m) => [m.type, m.stream, m.seq])).toEqual([
      ['participant.positions.v1', 'telemetry', 3],
      ['participant.comm-status.v1', 'telemetry', 4],
      ['participant.upserted.v1', 'operations', 2],
      ['incident.updated.v1', 'operations', 3],
      ['coverage.updated.v1', 'coverage', 5],
      ['coverage.gaps.v1', 'coverage', 6],
    ]);

    // Server-initiated stream.resync-required.v1 triggers a snapshot reload for telemetry.
    hub.pushMessage(recordedTraffic.messages[4]);
    await flushMicrotasks();
    expect(snapshots.telemetryCalls).toBe(2);

    // Server-initiated stream.resync-required.v1 for coverage triggers a coverage snapshot reload.
    hub.pushMessage({
      type: 'stream.resync-required.v1',
      incidentId: INCIDENT_ID,
      stream: 'control',
      time: '2026-11-25T10:00:41.000Z',
      data: { stream: 'coverage', reasonCode: 'stream.gap-detected' },
    });
    await flushMicrotasks();
    expect(snapshots.coverageCalls).toBe(2);

    unsubscribe();
    await flushMicrotasks();
    expect(hub.unsubscribeCalls).toEqual([INCIDENT_ID]);
    expect(feed.getHealth().connection).toBe('disconnected');
  });

  test('coverage stream 503 stream.unavailable marks unavailable, ignores messages, never retries until hub reconnect', async () => {
    const clock = createManualClock(Date.parse('2026-11-25T10:00:05.000Z'));
    const hub = new FakeHubServer();
    const snapshots = createSnapshotStub();
    snapshots.coverageUnavailable = true;
    const apiClient = createApiClient({ baseUrl: 'https://edge.test', fetch: snapshots.fetch });

    const feed = new HubFeed({
      incidentId: INCIDENT_ID,
      apiBaseUrl: 'https://edge.test',
      hubUrl: 'https://edge.test/hubs/c2',
      clock,
      apiClient,
      createConnection: hub.createConnection,
    });

    const received: AnyLiveMessage[] = [];
    const unsubscribe = feed.subscribe((msg) => received.push(msg));
    await flushMicrotasks();

    await expect(feed.loadSnapshot('coverage')).rejects.toMatchObject({
      status: 503,
      reasonCode: 'stream.unavailable',
    } satisfies Partial<ApiError>);
    expect(feed.getHealth().streams.coverage).toBe('unavailable');

    // Coverage messages are ignored and no retry timer is scheduled for coverage (ICD-002 §1.1 rule 4).
    hub.pushMessage(recordedTraffic.messages[5]);
    hub.pushMessage(recordedTraffic.messages[6]);
    clock.advance(60_000);
    await flushMicrotasks();

    expect(received).toEqual([]);
    expect(snapshots.coverageCalls).toBe(1);

    // On hub reconnect, the coverage stream is re-checked and becomes live if now served (ICD-002 §1.1 rule 4).
    snapshots.coverageUnavailable = false;
    hub.dropConnection();
    clock.advance(2_000);
    await flushMicrotasks(20);

    expect(snapshots.coverageCalls).toBe(2);
    expect(feed.getHealth().streams.coverage).toBe('live');
    unsubscribe();
  });

  test('coverage stream transient failure marks failed and retries with backoff', async () => {
    const clock = createManualClock(Date.parse('2026-11-25T10:00:05.000Z'));
    const hub = new FakeHubServer();
    const snapshots = createSnapshotStub();
    snapshots.coverageOnline = false;
    const apiClient = createApiClient({ baseUrl: 'https://edge.test', fetch: snapshots.fetch });

    const feed = new HubFeed({
      incidentId: INCIDENT_ID,
      apiBaseUrl: 'https://edge.test',
      hubUrl: 'https://edge.test/hubs/c2',
      clock,
      apiClient,
      createConnection: hub.createConnection,
    });

    const unsubscribe = feed.subscribe(() => undefined);
    await flushMicrotasks();

    await expect(feed.loadSnapshot('coverage')).rejects.toMatchObject({
      status: 503,
      reasonCode: 'service.unavailable',
    } satisfies Partial<ApiError>);
    expect(feed.getHealth().streams.coverage).toBe('failed');

    snapshots.coverageOnline = true;
    clock.advance(2_000);
    await flushMicrotasks(20);

    expect(snapshots.coverageCalls).toBe(2);
    expect(feed.getHealth().streams.coverage).toBe('live');
    unsubscribe();
  });
});

describe('HubFeed ICD-002 §1 sequencing with fromSeq, duplicates, latest-by-deviceTime, and unknown types', () => {
  test('applies overlapping merged batch (fromSeq <= asOfSeq < seq) latest-by-deviceTime and ignores duplicates', async () => {
    const clock = createManualClock(Date.parse('2026-11-25T10:00:05.000Z'));
    const hub = new FakeHubServer();
    const snapshots = createSnapshotStub();
    const apiClient = createApiClient({ baseUrl: 'https://edge.test', fetch: snapshots.fetch });

    const feed = new HubFeed({
      incidentId: INCIDENT_ID,
      apiBaseUrl: 'https://edge.test',
      hubUrl: 'https://edge.test/hubs/c2',
      clock,
      apiClient,
      createConnection: hub.createConnection,
    });

    const received: AnyLiveMessage[] = [];
    const unsubscribe = feed.subscribe((msg) => received.push(msg));
    await flushMicrotasks();

    // Buffer an overlapping merged batch (fromSeq: 1 <= asOfSeq: 2 < seq: 4) before snapshot loads:
    // P1 carries an OLDER deviceTime than the snapshot (must be dropped); P2 is new (must be kept).
    hub.pushMessage({
      type: 'participant.positions.v1',
      incidentId: INCIDENT_ID,
      stream: 'telemetry',
      fromSeq: 1,
      seq: 4,
      time: '2026-11-25T10:00:06.000Z',
      data: {
        items: [
          {
            participationId: P1,
            lat: 32.7,
            lon: 35.0,
            horizontalAccuracyM: 5,
            deviceTime: '2026-11-25T10:00:00.500Z', // older than snapshot's 10:00:01.000Z
            receivedAt: '2026-11-25T10:00:01.000Z',
            lowAccuracy: false,
            sourceType: 'simulator',
          },
          {
            participationId: P2,
            lat: 32.715,
            lon: 35.025,
            horizontalAccuracyM: 5,
            deviceTime: '2026-11-25T10:00:04.000Z',
            receivedAt: '2026-11-25T10:00:04.500Z',
            lowAccuracy: false,
            sourceType: 'simulator',
          },
        ],
      },
    });

    await feed.loadSnapshot('telemetry');
    expect(received).toHaveLength(1);
    const delivered = received[0];
    expect(delivered?.type).toBe('participant.positions.v1');
    if (delivered?.type === 'participant.positions.v1') {
      expect(delivered.data.items.map((i) => i.participationId)).toEqual([P2]);
    }

    // Duplicate message (seq <= wireLastSeq 4) is ignored.
    hub.pushMessage({
      type: 'participant.comm-status.v1',
      incidentId: INCIDENT_ID,
      stream: 'telemetry',
      seq: 4,
      time: '2026-11-25T10:00:07.000Z',
      data: {
        participationId: P1,
        commStatus: 'no-comms',
        lastDataReceivedAt: '2026-11-25T10:00:01.000Z',
      },
    });
    expect(received).toHaveLength(1);

    // Unknown message type at seq 5 advances sequence without error so seq 6 causes no gap.
    hub.pushMessage({
      type: 'future.telemetry.v1',
      incidentId: INCIDENT_ID,
      stream: 'telemetry',
      seq: 5,
      time: '2026-11-25T10:00:08.000Z',
      data: { note: 'additive evolution' },
    });
    hub.pushMessage({
      type: 'participant.comm-status.v1',
      incidentId: INCIDENT_ID,
      stream: 'telemetry',
      seq: 6,
      time: '2026-11-25T10:00:09.000Z',
      data: {
        participationId: P1,
        commStatus: 'no-comms',
        lastDataReceivedAt: '2026-11-25T10:00:01.000Z',
      },
    });
    expect(snapshots.telemetryCalls).toBe(1); // no resync triggered
    expect(received).toHaveLength(2);
    expect(received[1]?.type).toBe('participant.comm-status.v1');
    unsubscribe();
  });
});

describe('HubFeed server clock offset (ICD-002 §2.1, D3)', () => {
  test('computes offset from subscribeIncident midpoint and refines forward from live message time', async () => {
    const serverTimeMs = Date.parse('2026-11-25T10:00:10.000Z');
    // Local clock lags 10 seconds behind the server.
    const clock = createManualClock(serverTimeMs - 10_000);
    const hub = new FakeHubServer();
    hub.subscribeResult = {
      streams: { telemetry: 2, coverage: 0, operations: 1 },
      serverTime: '2026-11-25T10:00:10.000Z',
    };
    hub.onSubscribeHook = () => {
      // Simulate 200 ms round-trip during subscribeIncident call.
      clock.advance(200);
    };

    const snapshots = createSnapshotStub();
    const apiClient = createApiClient({ baseUrl: 'https://edge.test', fetch: snapshots.fetch });
    const feed = new HubFeed({
      incidentId: INCIDENT_ID,
      apiBaseUrl: 'https://edge.test',
      hubUrl: 'https://edge.test/hubs/c2',
      clock,
      apiClient,
      createConnection: hub.createConnection,
    });

    const unsubscribe = feed.subscribe(() => undefined);
    await flushMicrotasks();

    // Midpoint is (serverTimeMs - 10_000 + serverTimeMs - 9_800) / 2 = serverTimeMs - 9_900 => offset +9_900 ms.
    expect(feed.getHealth().serverClockOffsetMs).toBe(9_900);

    await feed.loadSnapshot('telemetry');
    // A live message whose time is 10_500 ms ahead of local clock moves offset forward to +10_500 ms.
    hub.pushMessage({
      ...recordedTraffic.messages[0],
      time: new Date(clock.now() + 10_500).toISOString(),
    });
    expect(feed.getHealth().serverClockOffsetMs).toBe(10_500);
    unsubscribe();
  });
});

describe('HubFeed recovery policy and gateway restart reconnection (ICD-002 §1.1, D4, S2-19 AC 2)', () => {
  test('marks stream failed after 3 consecutive gap-resyncs and retries with exponential backoff', async () => {
    const clock = createManualClock(Date.parse('2026-11-25T10:00:05.000Z'), () => 0.5);
    const hub = new FakeHubServer();
    const snapshots = createSnapshotStub();
    const apiClient = createApiClient({ baseUrl: 'https://edge.test', fetch: snapshots.fetch });

    const feed = new HubFeed({
      incidentId: INCIDENT_ID,
      apiBaseUrl: 'https://edge.test',
      hubUrl: 'https://edge.test/hubs/c2',
      clock,
      apiClient,
      createConnection: hub.createConnection,
    });

    const unsubscribe = feed.subscribe(() => undefined);
    await flushMicrotasks();
    await feed.loadSnapshot('telemetry');
    expect(snapshots.telemetryCalls).toBe(1);

    // Send a message with a persistent gap (seq 10 while snapshot stays at asOfSeq 2).
    // 3 consecutive resyncs still end in a gap -> stream becomes 'failed'.
    hub.pushMessage({
      ...recordedTraffic.messages[1],
      seq: 10,
    });
    await flushMicrotasks(40);

    expect(snapshots.telemetryCalls).toBe(4); // initial + 3 resync attempts
    expect(feed.getHealth().streams.telemetry).toBe('failed');

    // Snapshot now catches up to seq 10; backoff retry fires after 1 s and recovers the stream.
    snapshots.telemetry = () => ({ ...recordedTraffic.snapshots.telemetry, asOfSeq: 10 });
    clock.advance(999);
    await flushMicrotasks();
    expect(snapshots.telemetryCalls).toBe(4);

    clock.advance(1);
    await flushMicrotasks(20);
    expect(snapshots.telemetryCalls).toBe(5);
    expect(feed.getHealth().streams.telemetry).toBe('live');

    // Backoff was reset on success: a subsequent failure retries after 1 s (not 2 s).
    snapshots.telemetryOnline = false;
    hub.pushMessage(recordedTraffic.messages[4]); // trigger resync
    await flushMicrotasks(20);
    expect(feed.getHealth().streams.telemetry).toBe('failed');

    snapshots.telemetryOnline = true;
    clock.advance(1_000);
    await flushMicrotasks(20);
    expect(feed.getHealth().streams.telemetry).toBe('live');

    unsubscribe();
  });

  test('reconnects after a gateway restart within 30 s of recovery and resyncs without duplicates (NFR-801)', async () => {
    // Use worst-case positive jitter (random = 1) to verify cap stays <= 30 s.
    const clock = createManualClock(Date.parse('2026-11-25T10:00:05.000Z'), () => 1);
    const hub = new FakeHubServer();
    const snapshots = createSnapshotStub();
    const apiClient = createApiClient({ baseUrl: 'https://edge.test', fetch: snapshots.fetch });

    const feed = new HubFeed({
      incidentId: INCIDENT_ID,
      apiBaseUrl: 'https://edge.test',
      hubUrl: 'https://edge.test/hubs/c2',
      clock,
      apiClient,
      createConnection: hub.createConnection,
    });

    const delivered: AnyLiveMessage[] = [];
    const unsubscribe = feed.subscribe((msg) => {
      delivered.push(msg);
      // Simulate incident-state calling loadSnapshot on stream.resync-required.v1
      if (msg.type === 'stream.resync-required.v1') {
        void feed.loadSnapshot(msg.data.stream as 'telemetry' | 'operations');
      }
    });
    await flushMicrotasks();
    await feed.loadSnapshot('telemetry');
    await feed.loadSnapshot('operations');

    // Deliver live message seq 3..5 before outage.
    hub.pushMessage(recordedTraffic.messages[0]);
    expect(delivered.filter((m) => m.type === 'participant.positions.v1')).toHaveLength(1);

    // Gateway restarts and stays down for 90 seconds (pushing backoff to its 30 s cap).
    hub.online = false;
    hub.dropConnection();
    expect(feed.getHealth().connection).toBe('reconnecting');

    for (let s = 0; s < 90; s += 1) {
      clock.advance(1_000);
      await flushMicrotasks();
    }
    expect(feed.getHealth().connection).toBe('reconnecting');

    // Gateway recovers with updated telemetry snapshot at asOfSeq 5.
    const recoveryAt = clock.now();
    snapshots.telemetry = () => ({ ...recordedTraffic.snapshots.telemetry, asOfSeq: 5 });
    hub.online = true;

    // Advance second by second up to 30 s and verify reconnection occurs within <= 30 s.
    let reconnectedAt: number | undefined;
    for (let s = 0; s < 30; s += 1) {
      clock.advance(1_000);
      await flushMicrotasks();
      if (feed.getHealth().connection === 'connected') {
        reconnectedAt = clock.now();
        break;
      }
    }

    expect(reconnectedAt).toBeDefined();
    expect((reconnectedAt ?? Infinity) - recoveryAt).toBeLessThanOrEqual(30_000);
    await flushMicrotasks(20);
    expect(hub.subscribeCalls).toHaveLength(2);
    expect(feed.getHealth().streams.telemetry).toBe('live');
    expect(feed.getHealth().streams.operations).toBe('live');

    // Re-delivering seq 5 (already in snapshot) is ignored as duplicate; seq 6 is delivered once.
    const countBefore = delivered.filter((m) => m.stream === 'telemetry').length;
    hub.pushMessage(recordedTraffic.messages[0]); // seq 5 duplicate
    hub.pushMessage(recordedTraffic.messages[1]); // seq 6 new
    const telemetryAfter = delivered.filter((m) => m.stream === 'telemetry');
    expect(telemetryAfter).toHaveLength(countBefore + 1);
    expect(telemetryAfter.at(-1)?.type).toBe('participant.comm-status.v1');

    unsubscribe();
  });

  test('stops auto-reconnecting and notifies onSessionRevoked when hub closes with session.revoked (ICD-002 v0.5)', async () => {
    const clock = createManualClock(Date.parse('2026-11-25T10:00:05.000Z'), () => 0.5);
    const hub = new FakeHubServer();
    const snapshots = createSnapshotStub();
    const apiClient = createApiClient({ baseUrl: 'https://edge.test', fetch: snapshots.fetch });
    let revokedCount = 0;
    const feed = new HubFeed({
      incidentId: INCIDENT_ID,
      apiBaseUrl: 'https://edge.test',
      hubUrl: 'https://edge.test/hubs/c2',
      clock,
      apiClient,
      createConnection: hub.createConnection,
      onSessionRevoked: () => {
        revokedCount += 1;
      },
    });

    const unsubscribe = feed.subscribe(() => undefined);
    await flushMicrotasks(10);
    expect(feed.getHealth().connection).toBe('connected');

    hub.dropConnection(new Error('session.revoked'));
    await flushMicrotasks(10);

    expect(revokedCount).toBe(1);
    expect(feed.getHealth().connection).toBe('disconnected');

    // Advancing the clock does NOT reconnect after session.revoked
    clock.advance(60_000);
    await flushMicrotasks(10);
    expect(hub.subscribeCalls).toHaveLength(1);
    expect(feed.getHealth().connection).toBe('disconnected');

    unsubscribe();
  });

  test('stops retrying and records hubErrorCode on incident.not-found (ICD-002 §2.2 rule 3)', async () => {
    const clock = createManualClock(Date.parse('2026-11-25T10:00:05.000Z'), () => 0.5);
    const hub = new FakeHubServer();
    hub.onSubscribeHook = () => {
      throw new Error(
        'An unexpected error occurred invoking subscribeIncident: incident.not-found',
      );
    };
    const snapshots = createSnapshotStub();
    const apiClient = createApiClient({ baseUrl: 'https://edge.test', fetch: snapshots.fetch });
    const feed = new HubFeed({
      incidentId: INCIDENT_ID,
      apiBaseUrl: 'https://edge.test',
      hubUrl: 'https://edge.test/hubs/c2',
      clock,
      apiClient,
      createConnection: hub.createConnection,
    });

    const unsubscribe = feed.subscribe(() => undefined);
    await flushMicrotasks(10);
    expect(feed.getHealth().connection).toBe('disconnected');
    expect(feed.getHealth().hubErrorCode).toBe('incident.not-found');

    clock.advance(60_000);
    await flushMicrotasks(10);
    expect(hub.subscribeCalls).toHaveLength(1);
    unsubscribe();
  });

  test('records incident.lookup-unavailable and retries with backoff until lookup succeeds (ICD-002 §2.2 rule 3)', async () => {
    const clock = createManualClock(Date.parse('2026-11-25T10:00:05.000Z'), () => 0.5);
    const hub = new FakeHubServer();
    let failOnce = true;
    hub.onSubscribeHook = () => {
      if (failOnce) {
        failOnce = false;
        throw new Error('incident.lookup-unavailable');
      }
    };
    const snapshots = createSnapshotStub();
    const apiClient = createApiClient({ baseUrl: 'https://edge.test', fetch: snapshots.fetch });
    const feed = new HubFeed({
      incidentId: INCIDENT_ID,
      apiBaseUrl: 'https://edge.test',
      hubUrl: 'https://edge.test/hubs/c2',
      clock,
      apiClient,
      createConnection: hub.createConnection,
    });

    const unsubscribe = feed.subscribe(() => undefined);
    await flushMicrotasks(10);
    expect(feed.getHealth().connection).toBe('reconnecting');
    expect(feed.getHealth().hubErrorCode).toBe('incident.lookup-unavailable');

    clock.advance(1_000);
    await flushMicrotasks(10);
    expect(feed.getHealth().connection).toBe('connected');
    expect(feed.getHealth().hubErrorCode).toBeUndefined();
    unsubscribe();
  });
});
