#!/usr/bin/env node
// NFR-102 and NFR-103 at MVP capacity (S7-11; method: docs/performance/alerts-latency.md). The script is the field: 50 simulated participations of
// its own Exercise incident (created and driven with the simulator client credentials), each sampling every 2 s and uploading every 5 s as the
// demo scenario does, pulling its downlink every 5 s, and subscribed to `/hubs/field`. A C2 user is subscribed to `/hubs/c2`.
// Phase 1 (NFR-102): SOS events from the searchers; from `receivedAt` of `telemetry` (and from the send of the request) to `alert.upserted.v1`.
// Phase 2 (NFR-103): critical broadcasts to all; from `createdAt` of the downlink message (and from the send of the C2 request) to its first
// receipt per channel: hub push, batch response, pull. The result is printed as JSON; the incident is closed at the end.
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { HttpTransportType, HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import { apiAs, decode, provisionUser } from './auth.mjs';
import { connectHub, createClientCredentialsProvider, edgeUrl, sleep, waitFor } from './client.mjs';
import { closeExerciseIncident, FIELD_DEMO_POINT, summarizeLatencies } from './field-demo-lib.mjs';

const SEARCHERS = Number(process.env.ALERT_LATENCY_SEARCHERS ?? 50);
const SOS_SAMPLES = Number(process.env.ALERT_LATENCY_SOS_SAMPLES ?? 300);
const BROADCASTS = Number(process.env.ALERT_LATENCY_BROADCASTS ?? 12);
const SAMPLING_MS = 2_000;
const UPLOAD_MS = 5_000;
const PULL_MS = 5_000;
const TIMEOUT_MS = 30_000;
const log = (text) => console.error(`[alert-latency] ${text}`);

/** Wall clock with sub-millisecond steps. */
const now = () => performance.timeOrigin + performance.now();

const simulatorTokens = createClientCredentialsProvider();
const simulator = async (method, path, body) =>
  apiAs(await simulatorTokens.getToken(), method, path, body);
const account = await provisionUser('incident-commander', 'latency7');
let commanderToken;
let renewAt = 0;
const commander = async (method, path, body) => {
  if (now() > renewAt) {
    commanderToken = await account.token();
    renewAt = decode(commanderToken).exp * 1000 - 60_000;
  }
  return apiAs(commanderToken, method, path, body);
};
const must = (result, status, what) => {
  if (result.status !== status)
    throw new Error(`${what} answered ${result.status} ${result.reasonCode ?? ''}`);
  return result.data;
};

const startedAt = new Date().toISOString();
const opened = await waitFor(
  'the commander role reaches operations',
  async () => {
    const result = await commander('POST', '/v1/incidents', {
      name: `NFR-102/103 measurement ${startedAt}`,
      mode: 'exercise',
      primaryReferencePoint: FIELD_DEMO_POINT,
    });
    return result.status === 403 ? undefined : result;
  },
  30_000,
);
const incidentId = must(opened, 201, 'opening the incident').incidentId;
log(`incident ${incidentId}`);

let running = true;
const failures = { upload: 0, pull: 0, ack: 0 };
let uploads = 0;
/** messageId -> { createdAt, broadcastId, participationId, seen: { push, batch, pull } } */
const messages = new Map();

function received(channel, searcher, message, at) {
  searcher.seqs.set(message.recipientSeq, message.messageId);
  if (message.type !== 'critical-broadcast') return;
  let entry = messages.get(message.messageId);
  if (!entry) {
    entry = {
      createdAt: Date.parse(message.createdAt),
      broadcastId: message.payload.broadcastId,
      participationId: searcher.id,
      seen: {},
    };
    messages.set(message.messageId, entry);
  }
  entry.seen[channel] ??= at;
}

/** Acknowledges the contiguous prefix whose broadcasts every channel had (or 20 s passed), so that no channel is deprived of a sample. */
async function acknowledge(searcher) {
  let through = searcher.acked;
  const read = [];
  for (;;) {
    const messageId = searcher.seqs.get(through + 1);
    if (!messageId) break;
    const entry = messages.get(messageId);
    if (entry) {
      const all = entry.seen.push && entry.seen.batch && entry.seen.pull;
      if (!all && now() - entry.createdAt < 20_000) break;
      read.push(messageId);
    }
    through += 1;
  }
  if (through === searcher.acked) return;
  const result = await simulator('POST', '/v1/telemetry/downlink/ack', {
    participationId: searcher.id,
    throughSeq: through,
    userAcknowledgedMessageIds: read,
  });
  if (result.status === 204) searcher.acked = through;
  else failures.ack += 1;
}

async function uploadLoop(searcher, index) {
  let seq = 0;
  let reports = [];
  let nextSample = now() + Math.random() * SAMPLING_MS;
  let nextUpload = now() + Math.random() * UPLOAD_MS;
  while (running) {
    await sleep(Math.max(0, Math.min(nextSample, nextUpload) - now()));
    if (now() >= nextSample) {
      nextSample += SAMPLING_MS;
      reports.push({
        seq,
        deviceTime: new Date().toISOString(),
        // Every searcher walks north on its own strip, 20 m from the next, at about 1.4 m/s, and turns after 400 m.
        lat: FIELD_DEMO_POINT.lat - 0.0018 + Math.abs(((seq * 2.8 + 400) % 800) - 400) / 111_320,
        lon: FIELD_DEMO_POINT.lon - 0.005 + index * 0.00021,
        horizontalAccuracyM: 6,
      });
      seq += 1;
    }
    if (now() >= nextUpload && reports.length > 0) {
      nextUpload += UPLOAD_MS;
      const batch = reports;
      reports = [];
      const result = await simulator('POST', '/v1/telemetry/batches', {
        batchId: randomUUID(),
        participationId: searcher.id,
        sourceId: searcher.sourceId,
        sourceType: 'simulator',
        precisionClass: 'simulated',
        sentAt: new Date().toISOString(),
        reports: batch,
      });
      const at = now();
      if (result.status !== 200) {
        failures.upload += 1;
        continue;
      }
      uploads += 1;
      for (const message of result.data.downlink.messages) received('batch', searcher, message, at);
    }
  }
}

async function pullLoop(searcher) {
  await sleep(Math.random() * PULL_MS);
  let next = now();
  while (running) {
    const result = await simulator(
      'GET',
      `/v1/telemetry/downlink?participationId=${searcher.id}&afterSeq=${searcher.acked}`,
    );
    const at = now();
    if (result.status === 200)
      for (const message of result.data.messages) received('pull', searcher, message, at);
    else failures.pull += 1;
    await acknowledge(searcher);
    next += PULL_MS;
    await sleep(Math.max(0, next - now()));
  }
}

const searchers = [];
let c2;
let field;
const sos = [];
const broadcasts = [];
const loops = [];
let offsetMs = 0;
let bestRttMs = Infinity;
let failure;
try {
  for (let i = 0; i < SEARCHERS; i += 1) {
    const created = must(
      await simulator('POST', `/v1/incidents/${incidentId}/simulated-participations`, {
        displayName: `latency-${String(i + 1).padStart(3, '0')}`,
        requestId: randomUUID(),
        trustLevel: 'trained',
      }),
      201,
      'creating a participation',
    );
    must(
      await simulator('POST', `/v1/participations/${created.participationId}/state`, {
        targetState: 'scanning',
        expectedVersion: created.version,
      }),
      200,
      'starting to scan',
    );
    searchers.push({
      id: created.participationId,
      sourceId: `latency-${created.participationId}`,
      seqs: new Map(),
      acked: 0,
    });
  }
  const byId = new Map(searchers.map((s) => [s.id, s]));
  log(`${SEARCHERS} participations scanning`);

  field = new HubConnectionBuilder()
    .withUrl(`${edgeUrl}/hubs/field`, {
      accessTokenFactory: () => simulatorTokens.getToken(),
      transport: HttpTransportType.WebSockets,
    })
    .configureLogging(LogLevel.Warning)
    .build();
  field.on('onDownlink', (participationId, message) => {
    received('push', byId.get(participationId), message, now());
  });
  await field.start();
  for (const searcher of searchers)
    await waitFor(
      'the field hub knows the participation',
      () => field.invoke('subscribeParticipation', searcher.id).catch(() => undefined),
      30_000,
    );
  // telemetry learns a participation from the bus: give it that before the first upload.
  await sleep(5_000);
  searchers.forEach((searcher, i) => loops.push(uploadLoop(searcher, i), pullLoop(searcher)));

  const alerts = new Map(); // sourceEventId -> { alert, at }
  await commander('GET', '/v1/me');
  c2 = (
    await connectHub(
      incidentId,
      (message) => {
        const at = now();
        if (message.type === 'alert.upserted.v1' && message.data.state === 'open')
          alerts.set(message.data.sourceEventId, { alert: message.data, at });
      },
      { accessToken: commanderToken, transport: HttpTransportType.WebSockets },
    )
  ).connection;
  // Server clock offset (ICD-002 section 2.1), from the fastest of 20 round trips.
  for (let i = 0; i < 20; i += 1) {
    const before = now();
    const { serverTime } = await c2.invoke('subscribeIncident', incidentId);
    const after = now();
    if (after - before < bestRttMs) {
      bestRttMs = after - before;
      offsetMs = Date.parse(serverTime) - (before + after) / 2;
    }
  }
  await sleep(20_000); // the load settles

  log(`phase 1: ${SOS_SAMPLES} SOS events`);
  const phase1Started = now();
  const pending = [];
  for (let i = 0; i < SOS_SAMPLES; i += 1) {
    const searcher = searchers[i % SEARCHERS];
    pending.push(
      (async () => {
        const eventId = randomUUID();
        const sentAt = now();
        const result = await simulator('POST', '/v1/telemetry/priority-events', {
          eventId,
          participationId: searcher.id,
          sourceId: searcher.sourceId,
          sourceType: 'simulator',
          type: 'sos',
          deviceTime: new Date().toISOString(),
        });
        if (result.status !== 202) {
          sos.push({ error: `${result.status} ${result.reasonCode ?? ''}` });
          return;
        }
        const receivedAt = Date.parse(result.data.receivedAt);
        const hit = await waitFor('the alert', () => alerts.get(eventId), TIMEOUT_MS, 20).catch(
          () => undefined,
        );
        if (!hit) {
          sos.push({ error: 'not on the C2 hub within 30 s' });
          return;
        }
        sos.push({ fromReceived: hit.at + offsetMs - receivedAt, fromSend: hit.at - sentAt });
        const resolved = await commander('POST', `/v1/alerts/${hit.alert.alertId}/resolve-sos`, {
          note: 'latency sample',
          expectedVersion: hit.alert.version,
        });
        if (resolved.status !== 200) log(`resolve answered ${resolved.status}`);
      })(),
    );
    await sleep(200 + Math.random() * 400);
  }
  await Promise.all(pending);
  const phase1Seconds = (now() - phase1Started) / 1000;

  log(`phase 2: ${BROADCASTS} broadcasts`);
  const phase2Started = now();
  for (let i = 0; i < BROADCASTS; i += 1) {
    const sentAt = now();
    const sent = must(
      await commander('POST', `/v1/incidents/${incidentId}/broadcasts`, {
        scope: { kind: 'all' },
        text: `latency sample ${i + 1}`,
        requestId: randomUUID(),
      }),
      201,
      'sending a broadcast',
    );
    broadcasts.push({
      broadcastId: sent.broadcastId,
      sentAt,
      recipients: sent.recipients.length,
    });
    await sleep(7_000 + Math.random() * 5_000); // off the 5 s cycles of upload and pull
  }
  await sleep(25_000);
  const phase2Seconds = (now() - phase2Started) / 1000;

  const stats = (values) => {
    if (values.length === 0) return { count: 0 };
    const s = summarizeLatencies(values);
    return {
      count: s.count,
      p50Ms: Math.round(s.p50Ms),
      p95Ms: Math.round(s.p95Ms),
      maxMs: Math.round(s.maxMs),
    };
  };
  const sentAtOf = new Map(broadcasts.map((b) => [b.broadcastId, b.sentAt]));
  const expected = broadcasts.reduce((sum, b) => sum + b.recipients, 0);
  const channel = (name) => {
    const got = [...messages.values()].filter((m) => m.seen[name]);
    return {
      expected,
      missing: expected - got.length,
      fromCreatedAt: stats(got.map((m) => m.seen[name] + offsetMs - m.createdAt)),
      fromC2Request: stats(got.map((m) => m.seen[name] - sentAtOf.get(m.broadcastId))),
    };
  };
  const first = [...messages.values()].filter((m) => Object.keys(m.seen).length > 0);
  const ok = sos.filter((s) => !s.error);
  console.log(
    JSON.stringify(
      {
        startedAt,
        finishedAt: new Date().toISOString(),
        runSeconds: Math.round((now() - Date.parse(startedAt)) / 1000),
        incidentId,
        load: { searchers: SEARCHERS, SAMPLING_MS, UPLOAD_MS, PULL_MS, uploads, failures },
        clock: { offsetMs: Math.round(offsetMs), bestRttMs: Math.round(bestRttMs) },
        nfr102: {
          seconds: Math.round(phase1Seconds),
          sent: SOS_SAMPLES,
          errors: sos.filter((s) => s.error).map((s) => s.error),
          fromReceivedAt: stats(ok.map((s) => s.fromReceived)),
          fromRequestSend: stats(ok.map((s) => s.fromSend)),
        },
        nfr103: {
          seconds: Math.round(phase2Seconds),
          broadcasts: BROADCASTS,
          push: channel('push'),
          batchResponse: channel('batch'),
          pull: channel('pull'),
          firstOfAnyChannel: {
            fromCreatedAt: stats(
              first.map((m) => Math.min(...Object.values(m.seen)) + offsetMs - m.createdAt),
            ),
            fromC2Request: stats(
              first.map((m) => Math.min(...Object.values(m.seen)) - sentAtOf.get(m.broadcastId)),
            ),
          },
        },
      },
      null,
      2,
    ),
  );
} catch (error) {
  failure = error;
} finally {
  running = false;
  await Promise.allSettled(loops);
  await field?.stop();
  await c2?.stop();
  await closeExerciseIncident(commander, incidentId, 'latency measurement finished')
    .then((how) => log(`incident ${how}`))
    .catch((error) => log(`closing the incident failed: ${error.message}`));
}
if (failure) throw failure;
