#!/usr/bin/env node
// NFR-102 (S8-13): time from a field user's SOS request to its alert on a C2 subscriber. The path is the real one:
// the field user's bearer token -> edge gateway -> POST /v1/telemetry/priority-events -> Operations alert ->
// realtime-gateway -> /hubs/c2 `onMessage` (`alert.upserted.v1`), subscribed with `subscribeIncident` over WebSockets as
// the C2 web app does. The run uses its own Exercise incident and its own Trained probe user, so the live demo
// incident and the demo user are never touched; the probe incident is checked out and closed at the end.
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { HttpTransportType } from '@microsoft/signalr';
import { apiAs } from './auth.mjs';
import {
  ensureIncidentCommander,
  ensureTrainedUser,
  getSeededAdminToken,
  throwawayPassword,
} from './field-demo-auth.mjs';
import { FIELD_DEMO_POINT, makeSosEvent, summarizeLatencies } from './field-demo-lib.mjs';
import { connectHub, edgeUrl, sleep, waitFor } from './client.mjs';

const sampleCount = Number.parseInt(process.env.SOS_LATENCY_SAMPLES ?? '20', 10);
const eventTimeoutMs = Number.parseInt(process.env.SOS_LATENCY_TIMEOUT_MS ?? '15000', 10);
if (!Number.isInteger(sampleCount) || sampleCount < 1) {
  throw new Error('SOS_LATENCY_SAMPLES must be a positive integer.');
}
if (!Number.isInteger(eventTimeoutMs) || eventTimeoutMs < 1) {
  throw new Error('SOS_LATENCY_TIMEOUT_MS must be a positive integer.');
}
const debug = process.env.SOS_LATENCY_DEBUG === '1';
const log = (text) => console.error('[sos-latency] ' + text);
const probeUsername = process.env.SAR_SOS_PROBE_USERNAME ?? 'field-demo-nfr102';

const adminToken = await getSeededAdminToken();
const commanderToken = await ensureIncidentCommander(adminToken);
const c2Call = (method, path, body) => apiAs(commanderToken, method, path, body);
// The probe's password is replaced on every run and never stored.
const probe = await ensureTrainedUser({
  adminToken,
  username: probeUsername,
  displayName: 'Sprint 8 NFR-102 probe',
  password: throwawayPassword(),
});
const fieldToken = probe.accessToken;
const fieldMe = await apiAs(fieldToken, 'GET', '/v1/me');
if (fieldMe.status !== 200) throw new Error('Probe /v1/me answered ' + fieldMe.status + '.');

const opened = await c2Call('POST', '/v1/incidents', {
  name: 'S8-13 NFR-102 measurement ' + new Date().toISOString().slice(0, 16) + 'Z',
  mode: 'exercise',
  primaryReferencePoint: FIELD_DEMO_POINT,
});
if (opened.status !== 201) {
  throw new Error('Opening the measurement incident answered ' + opened.status + '.');
}
const incidentId = opened.data.incidentId;
log('measurement incident ' + incidentId);

const snapshot = async () => {
  const result = await c2Call('GET', '/v1/c2/incidents/' + incidentId + '/operations-snapshot');
  if (result.status !== 200)
    throw new Error('Reading the operations snapshot answered ' + result.status + '.');
  return result.data;
};

// Waiters by the SOS eventId; the alert carries it as `sourceEventId`.
const pending = new Map();
let lastOperationsSeq = 0;
let resyncInFlight = false;
let resyncAgain = false;

const settleAlert = (alert, deliveryPath) => {
  const waiter = pending.get(alert?.sourceEventId);
  if (waiter) {
    pending.delete(alert.sourceEventId);
    waiter.resolve({ alert, receivedAt: performance.now(), deliveryPath });
  }
};

// What the C2 does on a gap or `stream.resync-required.v1`: read the snapshot and continue from its `asOfSeq`.
const reconcileOperationsSnapshot = async () => {
  if (resyncInFlight) {
    resyncAgain = true;
    return;
  }
  resyncInFlight = true;
  try {
    do {
      resyncAgain = false;
      const current = await snapshot();
      lastOperationsSeq = Math.max(lastOperationsSeq, current.asOfSeq);
      for (const alert of current.alerts ?? []) settleAlert(alert, 'snapshot-after-resync');
    } while (resyncAgain);
  } catch (error) {
    log('resync failed: ' + error.message);
  } finally {
    resyncInFlight = false;
  }
};

const onMessage = (message) => {
  if (debug) {
    log(
      'hub ' +
        JSON.stringify({
          type: message?.type,
          stream: message?.stream,
          seq: message?.seq,
          fromSeq: message?.fromSeq,
          sourceEventId: message?.data?.sourceEventId,
        }),
    );
  }
  if (message?.incidentId !== incidentId) return;
  if (message.type === 'stream.resync-required.v1') {
    if (message.data?.stream === 'operations') void reconcileOperationsSnapshot();
    return;
  }
  if (message.stream !== 'operations' || typeof message.seq !== 'number') return;
  if (message.seq <= lastOperationsSeq) return;
  if ((message.fromSeq ?? message.seq) > lastOperationsSeq + 1) {
    if (debug) log('gap after ' + lastOperationsSeq + ': resync');
    void reconcileOperationsSnapshot();
    return;
  }
  lastOperationsSeq = message.seq;
  if (message.type === 'alert.upserted.v1') settleAlert(message.data, 'signalr');
};

const waitForAlert = (eventId) => {
  let cancel;
  const promise = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(eventId);
      reject(new Error('Timed out waiting for the C2 alert of SOS event ' + eventId + '.'));
    }, eventTimeoutMs);
    pending.set(eventId, {
      resolve: (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
    });
    cancel = () => {
      clearTimeout(timeout);
      pending.delete(eventId);
    };
  });
  return { promise, cancel };
};

let participation;
let connection;
let subscription;
const samples = [];
const paths = [];
const deliveryPaths = { signalr: 0, 'snapshot-after-resync': 0 };
const sourceId = 's8-13-probe-' + fieldMe.data.user.userId;
let failure;
try {
  const joined = await apiAs(
    fieldToken,
    'POST',
    '/v1/incidents/' + incidentId + '/participations',
    {
      requestId: randomUUID(),
      dataNoticeAcceptedAt: new Date().toISOString(),
      batteryPctAtJoin: 100,
    },
  );
  if (joined.status !== 201) {
    throw new Error(
      'Joining the measurement incident answered ' +
        joined.status +
        ' ' +
        (joined.reasonCode ?? '') +
        '.',
    );
  }
  participation = joined.data;

  // Subscribe once the gateway has seen everything the snapshot holds, so the first message continues the sequence.
  for (let attempt = 0; attempt < 20 && !subscription; attempt += 1) {
    const current = await snapshot();
    lastOperationsSeq = current.asOfSeq;
    const hub = await connectHub(incidentId, onMessage, {
      accessToken: commanderToken,
      transport: HttpTransportType.WebSockets,
    });
    if (hub.subscribed.streams.operations >= current.asOfSeq) {
      ({ connection, subscribed: subscription } = hub);
    } else {
      await hub.connection.stop();
      await sleep(250);
    }
  }
  if (!subscription) {
    throw new Error('The C2 hub operations stream did not catch up with the snapshot.');
  }

  for (let index = 0; index < sampleCount; index += 1) {
    const eventId = randomUUID();
    if (debug) log('sample ' + (index + 1) + ' event ' + eventId);
    const received = waitForAlert(eventId);
    const startedAt = performance.now();
    const sent = await apiAs(
      fieldToken,
      'POST',
      '/v1/telemetry/priority-events',
      makeSosEvent({
        eventId,
        participationId: participation.participationId,
        sourceId,
        deviceTime: new Date().toISOString(),
      }),
    ).catch((error) => {
      received.cancel();
      throw error;
    });
    if (sent.status !== 202) {
      received.cancel();
      throw new Error(
        'SOS ' + (index + 1) + ' answered ' + sent.status + ' ' + (sent.reasonCode ?? '') + '.',
      );
    }
    const { alert, receivedAt, deliveryPath } = await received.promise;
    samples.push(receivedAt - startedAt);
    paths.push(deliveryPath);
    deliveryPaths[deliveryPath] += 1;

    // Resolve it as a C2 operator would: an open SOS would absorb the next one into the same alert.
    const resolved = await c2Call('POST', '/v1/alerts/' + alert.alertId + '/resolve-sos', {
      note: 'S8-13 NFR-102 latency sample ' + (index + 1),
      expectedVersion: alert.version,
    });
    if (resolved.status !== 200) {
      throw new Error('Resolving SOS ' + (index + 1) + ' answered ' + resolved.status + '.');
    }
  }
} catch (error) {
  failure = error;
} finally {
  await cleanUp();
}
if (failure) throw failure;

async function cleanUp() {
  const step = async (what, action) => {
    try {
      await action();
    } catch (error) {
      log('clean-up: ' + what + ' failed: ' + error.message);
    }
  };
  await step('closing the hub connection', async () => connection?.stop());
  await step('resolving open SOS alerts', async () => {
    for (const alert of (await snapshot()).alerts ?? []) {
      if (alert.type === 'sos' && alert.state !== 'resolved') {
        await c2Call('POST', '/v1/alerts/' + alert.alertId + '/resolve-sos', {
          note: 'S8-13 NFR-102 measurement clean-up',
          expectedVersion: alert.version,
        });
      }
    }
  });
  if (participation) {
    await step('checking the probe out', async () => {
      const checkOut = await apiAs(fieldToken, 'POST', '/v1/telemetry/priority-events', {
        eventId: randomUUID(),
        participationId: participation.participationId,
        sourceId,
        sourceType: 'phone',
        deviceTime: new Date().toISOString(),
        type: 'check-out',
        payload: {},
      });
      if (checkOut.status !== 202) throw new Error('check-out answered ' + checkOut.status);
      await waitFor(
        'the probe participation to check out',
        async () =>
          (await snapshot()).participants.find(
            (item) => item.participationId === participation.participationId,
          )?.state === 'checked-out',
        15_000,
      );
    });
  }
  await step('closing the measurement incident', async () => {
    const current = await c2Call('GET', '/v1/incidents/' + incidentId);
    let version = current.data.incident.version;
    if (current.data.incident.subStatus !== 'demobilizing') {
      const ended = await c2Call('POST', '/v1/incidents/' + incidentId + '/end-search', {
        expectedVersion: version,
      });
      if (ended.status !== 200) throw new Error('end-search answered ' + ended.status);
      version = ended.data.version;
    }
    let closed = await c2Call('POST', '/v1/incidents/' + incidentId + '/close', {
      outcome: 'exercise',
      expectedVersion: version,
    });
    if (closed.status === 409 && closed.reasonCode === 'incident.accountability-not-empty') {
      closed = await c2Call('POST', '/v1/incidents/' + incidentId + '/close', {
        outcome: 'exercise',
        override: { reason: 'S8-13 NFR-102 measurement finished' },
        expectedVersion: version,
      });
    }
    if (closed.status !== 200) throw new Error('close answered ' + closed.status);
  });
}

console.log(
  JSON.stringify(
    {
      measuredAtUtc: new Date().toISOString(),
      environment: 'Development Compose stack, edge gateway ' + edgeUrl,
      incidentId,
      path: 'field-user bearer token -> edge POST /v1/telemetry/priority-events -> Operations alert -> realtime-gateway /hubs/c2 (WebSockets) -> C2 subscriber (Incident Commander token)',
      start: 'immediately before the field user HTTP request is sent',
      end: 'the C2 subscriber holds the alert (sourceEventId): from the live alert.upserted.v1 (via signalr), or, as the C2 does after a sequence gap or stream.resync-required.v1, from the Operations snapshot it reloads (via snapshot-after-resync)',
      percentileMethod: 'nearest rank: p50 is sorted sample ceil(0.50 n), p95 is ceil(0.95 n)',
      ...summarizeLatencies(samples),
      samples: samples.map((sample, index) => ({
        ms: Number(sample.toFixed(1)),
        via: paths[index],
      })),
      deliveryPaths,
      subscription,
    },
    null,
    2,
  ),
);
