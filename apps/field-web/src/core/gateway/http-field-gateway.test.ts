// @vitest-environment node
// HttpFieldGateway (S8-12): every operation through the generated clients against the mocked server answering with
// contracts/examples, the wire validated against contracts/schemas, and the HTTP failures mapped to the core's errors.
import type {
  DownlinkAck,
  FieldParticipationView as ContractView,
  LocationBatch,
  PriorityEvent,
} from '@sar/contracts';
import { afterEach, expect, test } from 'vitest';
import {
  contractExample,
  contractMockServer,
  examplesBackend,
  type ContractMockServer,
} from '../../test/contract-mock-server';
import { createClockSkewMonitor } from '../clock-skew';
import type { FieldGateway } from './field-gateway';
import { GatewayError, NetworkError } from './field-gateway';
import { HttpFieldGateway } from './http-field-gateway';

const PARTICIPATION = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02';
const INCIDENT = '0b8f4f0a-5f0e-4c2b-9d7e-1a2b3c4d5e01';

let server: ContractMockServer;

function setup(backend: FieldGateway = examplesBackend(), token: string | null = 'field-token') {
  server = contractMockServer(backend);
  return new HttpFieldGateway({
    baseUrl: 'https://edge.test/',
    getAccessToken: () => Promise.resolve(token),
    fetch: server.fetch,
  });
}

afterEach(() => {
  expect(server.issues).toEqual([]);
  server.dispose();
});

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error('expected a failure');
    },
    (error: unknown) => error,
  );

test('ICD-001: batches, priority events, pull, and ack at the generated paths with the bearer token', async () => {
  const gateway = setup();
  const batch = contractExample<LocationBatch>('location.LocationBatch.full.json');
  expect(await gateway.uploadBatch(batch)).toEqual(contractExample('location.BatchResult.ok.json'));
  const sos = contractExample<PriorityEvent>('location.PriorityEvent.sos.json');
  expect(await gateway.sendPriorityEvent(sos)).toEqual(
    contractExample('location.PriorityEventResult.received.json'),
  );
  expect(await gateway.pullDownlink(PARTICIPATION, 6)).toEqual(
    contractExample('downlink.Downlink.with-config.json'),
  );
  await gateway.pullDownlink(PARTICIPATION);
  await gateway.ackDownlink(contractExample<DownlinkAck>('downlink.DownlinkAck.example.json'));

  expect(server.requests.map((r) => [r.method, r.path, r.query])).toEqual([
    ['POST', '/v1/telemetry/batches', {}],
    ['POST', '/v1/telemetry/priority-events', {}],
    ['GET', '/v1/telemetry/downlink', { participationId: PARTICIPATION, afterSeq: '6' }],
    ['GET', '/v1/telemetry/downlink', { participationId: PARTICIPATION }],
    ['POST', '/v1/telemetry/downlink/ack', {}],
  ]);
  expect(server.requests.every((r) => r.authorization === 'Bearer field-token')).toBe(true);
  expect(server.requests[0]!.body).toEqual(batch);
});

test('ICD-004 §1.21: list, join, owned read, and state change map to the core types', async () => {
  const gateway = setup();
  const incident = contractExample('operations.FieldIncident.example.json');
  expect(await gateway.listIncidents()).toEqual({ items: [incident] });

  const participation = contractExample('operations.Participation.example.json');
  expect(
    await gateway.requestJoin(INCIDENT, {
      requestId: 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f',
      dataNoticeAcceptedAt: '2026-12-07T08:00:00.000Z',
      batteryPctAtJoin: 80,
    }),
  ).toEqual(participation);

  const view = contractExample<ContractView>('operations.FieldParticipationView.example.json');
  expect(await gateway.getParticipation(PARTICIPATION)).toEqual(view);

  expect(
    await gateway.changeState(PARTICIPATION, { targetState: 'scanning', expectedVersion: 1 }),
  ).toEqual(participation);

  expect(server.requests.map((r) => [r.method, r.path])).toEqual([
    ['GET', '/v1/field/incidents'],
    ['POST', `/v1/incidents/${INCIDENT}/participations`],
    ['GET', `/v1/field/participations/${PARTICIPATION}`],
    ['POST', `/v1/participations/${PARTICIPATION}/state`],
  ]);
});

test('ICD-002 §4.3: the own coverage keeps every polygon, its quality, and nothing else (FR-613)', async () => {
  const example = contractExample<{ items: { geometry: { coordinates: number[][][] } }[] }>(
    'c2.OwnCoverage.example.json',
  );
  const geometry = example.items[0]!.geometry;
  const gateway = setup();

  expect(await gateway.getOwnCoverage(PARTICIPATION)).toEqual({
    items: [{ quality: 'normal', geometry }],
  });
  expect(server.requests.map((r) => [r.method, r.path])).toEqual([
    ['GET', `/v1/field/participations/${PARTICIPATION}/coverage`],
  ]);
});

test('a multi-polygon area is drawn by its first polygon; a non-areal geometry has no area (OQ-146)', async () => {
  const view = contractExample<ContractView>('operations.FieldParticipationView.example.json');
  const ring = (view.incident.searchArea as { coordinates: number[][][] }).coordinates;
  const backend: FieldGateway = {
    ...examplesBackend(),
    getParticipation: (id) =>
      Promise.resolve(
        (id === 'multi'
          ? {
              ...view,
              incident: {
                ...view.incident,
                searchArea: { type: 'MultiPolygon', coordinates: [ring] },
              },
            }
          : {
              ...view,
              incident: {
                ...view.incident,
                searchArea: { type: 'Point', coordinates: [34.95, 31.01] },
              },
              assignment: {
                assignmentId: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
                taskId: 'b1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
                taskName: 'Trail',
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [34.95, 31.01],
                    [34.96, 31.02],
                  ],
                },
                sweepWidthM: 20,
                state: 'assigned',
              },
            }) as never,
      ),
  };
  const gateway = setup(backend);
  expect((await gateway.getParticipation('multi')).incident.searchArea).toEqual({
    type: 'Polygon',
    coordinates: ring,
  });
  const point = await gateway.getParticipation('point');
  expect(point.incident.searchArea).toBeUndefined();
  expect(point.assignment).toBeUndefined();
});

test('a Problem answer becomes a GatewayError with its status, reasonCode, and data', async () => {
  const gateway = setup({
    ...examplesBackend(),
    changeState: () =>
      Promise.reject(
        new GatewayError(409, 'participation.version-conflict', { currentVersion: 3 }),
      ),
  });
  const error = await failure(
    gateway.changeState(PARTICIPATION, { targetState: 'scanning', expectedVersion: 1 }),
  );
  expect(error).toBeInstanceOf(GatewayError);
  expect(error).toMatchObject({
    status: 409,
    reasonCode: 'participation.version-conflict',
    details: { currentVersion: 3 },
  });
});

test('no token: no Authorization header, and the 401 without a body reads as auth.unauthenticated', async () => {
  const gateway = setup(examplesBackend(), null);
  const error = await failure(gateway.listIncidents());
  expect(error).toBeInstanceOf(GatewayError);
  expect(error).toMatchObject({ status: 401, reasonCode: 'auth.unauthenticated' });
  expect(server.requests[0]!.authorization).toBeUndefined();
});

test('a server failure without a body is retryable; an unreached server is a NetworkError', async () => {
  server = contractMockServer(examplesBackend());
  const unavailable = new HttpFieldGateway({
    baseUrl: '',
    getAccessToken: () => Promise.resolve('t'),
    fetch: () => Promise.resolve(new Response(null, { status: 503 })),
  });
  expect(await failure(unavailable.listIncidents())).toMatchObject({
    status: 503,
    reasonCode: 'server.unavailable',
  });

  const offline = setup({
    ...examplesBackend(),
    pullDownlink: () => Promise.reject(new NetworkError()),
  });
  expect(await failure(offline.pullDownlink(PARTICIPATION))).toBeInstanceOf(NetworkError);
});

test('a request without an answer times out as a NetworkError', async () => {
  server = contractMockServer(examplesBackend());
  const gateway = new HttpFieldGateway({
    baseUrl: '',
    getAccessToken: () => Promise.resolve('t'),
    requestTimeoutMs: 20,
    fetch: (_input, init) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason as Error)),
      ),
  });
  expect(await failure(gateway.listIncidents())).toBeInstanceOf(NetworkError);
});

test('S9-07: an upload reads BatchResult.serverTime for the clock skew warning (no Date header needed)', async () => {
  // The example answers `serverTime: 2026-11-25T08:15:41.000Z`; the mocked answers carry no `Date` (as cross-origin).
  const device = { at: Date.parse('2026-11-25T08:17:15.000Z'), now: () => device.at };
  const clockSkew = createClockSkewMonitor(device);
  server = contractMockServer(examplesBackend());
  const gateway = new HttpFieldGateway({
    baseUrl: 'https://edge.test/',
    getAccessToken: () => Promise.resolve('field-token'),
    fetch: clockSkew.wrapFetch(server.fetch),
    clockSkew,
  });
  await gateway.pullDownlink(PARTICIPATION);
  expect(clockSkew.state.getSnapshot().skewSec).toBeNull();
  await gateway.uploadBatch(contractExample<LocationBatch>('location.LocationBatch.full.json'));
  expect(clockSkew.state.getSnapshot().skewSec).toBe(94);
});
