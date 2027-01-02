// @vitest-environment node
// S16-06 (#458): no silent data loss (NFR-302 AC 1) and the buffer capacity (NFR-301 AC 1; FR-505 AC 2, 3).
// The buffer has no cap of its own: one record per report on the device, limited only by the browser's storage.
import type { LocationBatch } from '@sar/contracts';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { contractCheckedGateway } from '../test/contracts';
import { createCore } from './create-core';
import { Uplink } from './engine/uplink';
import { teamLeaderFixture } from './fixture/demo-fixture';
import { type FieldGateway, NetworkError } from './gateway/field-gateway';
import { LoopbackFieldGateway } from './gateway/loopback-gateway';
import type { LocationListener } from './location/location-provider';
import { systemClock } from './platform/clock';
import { createSettableSignal } from './platform/signals';
import { createMemoryStorage, type KeyValueStorage } from './platform/storage';
import type { FieldCore } from './types';

const fixture = teamLeaderFixture();
const EXERCISE = fixture.incidents[0]!.incident.incidentId;
const SAMPLE_MS = 2000; // the default sampling interval

let loopback: LoopbackFieldGateway;
let gateway: FieldGateway;
let storage: KeyValueStorage;
let location: LocationListener | undefined;
let cores: FieldCore[];
/** The `seq` of every report in every upload the server answered. */
let delivered: number[];

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2027-01-02T09:00:00.000Z') });
  loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
  storage = createMemoryStorage();
  delivered = [];
  cores = [];
  location = undefined;
  const inner = contractCheckedGateway(loopback).gateway;
  gateway = {
    ...inner,
    uploadBatch: async (batch, options) => {
      const result = await inner.uploadBatch(batch, options);
      delivered.push(...batch.reports.map((r) => r.seq));
      return result;
    },
  };
});

afterEach(() => {
  for (const core of cores) core.dispose();
  loopback.dispose();
  vi.useRealTimers();
});

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function start(): Promise<FieldCore> {
  const core = createCore({
    gateway,
    clock: systemClock,
    storage,
    location: {
      start: (listener) => (location = listener),
      stop: () => {},
      setCollecting: () => {},
    },
    visibility: createSettableSignal(true),
    user: {
      userId: fixture.user.userId,
      displayName: fixture.user.displayName,
      capabilities: fixture.user.capabilities,
    },
    random: () => 0.5,
  });
  cores.push(core);
  await core.ready;
  await core.signIn();
  return core;
}

/** Walks for `ms`, one fix per sampling interval. */
async function walk(ms: number): Promise<void> {
  for (let t = 0; t < ms; t += SAMPLE_MS) {
    location!.onSample({ lat: 31, lon: 35 + t * 1e-9, accuracyM: 5, deviceTime: Date.now() });
    await advance(SAMPLE_MS);
  }
}

describe('a 30-minute outage (NFR-302 AC 1)', () => {
  test(
    'every seq arrives once, across an app restart in the middle',
    { timeout: 60_000 },
    async () => {
      let core = await start();
      await core.refreshIncidents();
      core.selectIncident(EXERCISE);
      core.acceptDataNotice();
      expect(await core.join()).toEqual({ ok: true });
      await core.enableLocation();
      await advance(6000);
      expect((await core.startScan()).ok).toBe(true);
      await walk(60_000);

      const before = delivered.length;
      loopback.setNetworkAvailable(false);
      await walk(15 * 60_000);
      core.dispose();
      core = await start(); // the phone restarts the app with no network (FR-505 AC 3)
      await core.enableLocation();
      await walk(15 * 60_000);
      expect(core.stores.link.getSnapshot().bufferedCount).toBe(900); // all 30 minutes of fixes

      loopback.setNetworkAvailable(true);
      await advance(120_000);

      expect(core.stores.link.getSnapshot().bufferedCount).toBe(0);
      const seqs = [...delivered].sort((a, b) => a - b);
      expect(new Set(seqs).size).toBe(seqs.length); // none twice
      expect(seqs).toEqual(seqs.map((_, i) => seqs[0]! + i)); // none missing
      expect(seqs).toHaveLength(before + 900);
    },
  );
});

describe('the buffer capacity (NFR-301 AC 1)', () => {
  test('8 hours of reports are kept offline and all uploaded', { timeout: 60_000 }, async () => {
    const REPORTS = (8 * 60 * 60 * 1000) / SAMPLE_MS;
    let online = false;
    const sent: number[] = [];
    let largest = 0;
    let id = 0;
    const uplink = new Uplink({
      gateway: {
        uploadBatch: (batch: LocationBatch) => {
          if (!online) return Promise.reject(new NetworkError());
          largest = Math.max(largest, batch.reports.length);
          sent.push(...batch.reports.map((r) => r.seq));
          return Promise.resolve({
            batchId: batch.batchId,
            serverTime: new Date().toISOString(),
            downlink: { messages: [], collection: { mode: 'scanning' }, configVersion: 1 },
          });
        },
      } as unknown as FieldGateway,
      clock: systemClock,
      storage,
      newId: () => `id-${(id += 1)}`,
      appVersion: 'test',
      onResult: () => {},
      onForbidden: () => {},
      onReachability: () => {},
      onChange: () => {},
    });
    await uplink.init();
    for (let i = 0; i < REPORTS; i += 1)
      await uplink.add('p-1', { lat: 31, lon: 35, accuracyM: 5, deviceTime: Date.now() + i });
    expect(await uplink.flush()).toBe('retry');
    expect(uplink.count).toBe(REPORTS);

    online = true;
    expect(await uplink.flush()).toBe('sent');
    expect(uplink.count).toBe(0);
    expect(REPORTS).toBe(14_400);
    expect(sent).toHaveLength(REPORTS);
    expect(new Set(sent).size).toBe(REPORTS);
    expect(largest).toBe(500); // ICD-001 §2.3
    expect(await storage.keys('telemetry.report.')).toEqual([]);
  });
});
