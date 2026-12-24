// @vitest-environment node
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, test } from 'vitest';
import type { LocationBatch } from '@sar/contracts';
import { contractCheckedGateway } from '../../test/contracts';
import type { FieldBatchResult, FieldGateway } from '../gateway/field-gateway';
import { GatewayError, NetworkError } from '../gateway/field-gateway';
import { createClockSkewMonitor } from '../clock-skew';
import { HttpFieldGateway } from '../gateway/http-field-gateway';
import { demoFixture } from '../fixture/demo-fixture';
import { IndexedDbStorage } from '../platform/indexeddb-storage';
import type { Clock } from '../platform/clock';
import type { LocationSample } from '../location/location-feed';
import { Uplink } from './uplink';

const PARTICIPATION_ID = '00000000-0000-4000-8000-000000000001';
const baseTime = Date.parse('2026-12-08T08:00:00.000Z');
let dbNumber = 0;
const checkedGateways: ReturnType<typeof contractCheckedGateway>[] = [];

afterEach(() => {
  for (const checked of checkedGateways) expect(checked.issues).toEqual([]);
  checkedGateways.length = 0;
});

function storage(): IndexedDbStorage {
  const store = new IndexedDbStorage(`uplink-test-${++dbNumber}`, new IDBFactory(), {
    persist: async () => true,
  });
  return store;
}

function clockAt(initial: number): { clock: Clock; setNow(value: number): void } {
  let now = initial;
  return {
    clock: {
      now: () => now,
      setTimeout: () => 0,
      clearTimeout: () => undefined,
    },
    setNow: (value) => {
      now = value;
    },
  };
}

function result(batch: LocationBatch): FieldBatchResult {
  return {
    batchId: batch.batchId,
    acceptedCount: batch.reports.length,
    duplicateCount: 0,
    rejected: [],
    serverTime: '2026-12-08T08:00:00.000Z',
    downlink: { messages: [], collection: { mode: 'scanning' }, configVersion: 1 },
  };
}

function idFactory() {
  let value = 1;
  return () => `00000000-0000-4000-8000-${(value++).toString(16).padStart(12, '0')}`;
}

function setupUplink(store: IndexedDbStorage, gateway: FieldGateway, clock: Clock) {
  return new Uplink({
    gateway,
    clock,
    storage: store,
    newId: idFactory(),
    appVersion: 'test',
    onResult: () => undefined,
    onForbidden: () => undefined,
    onReachability: () => undefined,
    onChange: () => undefined,
  });
}

function checkedGateway(
  uploadBatch: (batch: LocationBatch) => Promise<FieldBatchResult>,
): ReturnType<typeof contractCheckedGateway> {
  const inner = { uploadBatch } as unknown as FieldGateway;
  const checked = contractCheckedGateway(inner);
  checkedGateways.push(checked);
  return checked;
}

function sample(deviceTime: number): LocationSample {
  return {
    deviceTime,
    lat: 31.7767,
    lon: 35.2345,
    accuracyM: 4.2,
    speedMps: 0.9,
    headingDeg: 42,
  };
}

describe('durable telemetry buffer (S8-04)', () => {
  test('keeps an offline buffer and source sequence across a reload, then uploads in order', async () => {
    const store = storage();
    const time = clockAt(baseTime);
    let online = false;
    const batches: LocationBatch[] = [];
    const checked = checkedGateway(async (batch) => {
      if (!online) throw new NetworkError();
      batches.push(structuredClone(batch));
      return result(batch);
    });
    const first = setupUplink(store, checked.gateway, time.clock);
    await first.init();
    const sourceId = first.sourceId;
    for (let index = 0; index < 6; index += 1)
      await first.add(PARTICIPATION_ID, sample(baseTime + index * 2000));
    expect(await first.flush()).toBe('retry');

    const reloaded = setupUplink(store, checked.gateway, time.clock);
    await reloaded.init();
    expect(reloaded.sourceId).toBe(sourceId);
    expect(reloaded.count).toBe(6);
    online = true;
    expect(await reloaded.flush()).toBe('sent');
    expect(batches.flatMap((batch) => batch.reports.map((report) => report.seq))).toEqual([
      0, 1, 2, 3, 4, 5,
    ]);
    expect(batches.every((batch) => batch.sourceId === sourceId)).toBe(true);
    expect(reloaded.count).toBe(0);
    expect(await store.entries('telemetry.report.')).toHaveLength(0);
  });

  test('buffers and uploads eight hours at the downlink sampling interval', async () => {
    const store = storage();
    const { config } = demoFixture();
    const time = clockAt(baseTime);
    const samplesExpected = (8 * 60 * 60) / config.samplingIntervalSec;
    const batches: LocationBatch[] = [];
    const checked = checkedGateway(async (batch) => {
      batches.push(structuredClone(batch));
      return result(batch);
    });
    const uplink = setupUplink(store, checked.gateway, time.clock);
    await uplink.init();
    for (let index = 0; index < samplesExpected; index += 1) {
      const deviceTime = baseTime + index * config.samplingIntervalSec * 1000;
      time.setNow(deviceTime);
      await uplink.add(PARTICIPATION_ID, sample(deviceTime));
    }
    expect(uplink.count).toBe(samplesExpected);
    expect(await uplink.flush()).toBe('sent');

    const reports = batches.flatMap((batch) => batch.reports);
    expect(batches.every((batch) => batch.reports.length <= 500)).toBe(true);
    expect(reports).toHaveLength(samplesExpected);
    expect(reports.map((report) => report.seq)).toEqual(
      Array.from({ length: samplesExpected }, (_, index) => index),
    );
    expect(await store.entries('telemetry.report.')).toHaveLength(0);
  }, 120_000);

  test('retries participation.not-found for 60 seconds and drops the batch after that window', async () => {
    const store = storage();
    const time = clockAt(baseTime);
    let forbidden: string | null = null;
    const inner = {
      async uploadBatch() {
        throw new GatewayError(404, 'participation.not-found');
      },
    } as unknown as FieldGateway;
    const checked = contractCheckedGateway(inner);
    checkedGateways.push(checked);
    const uplink = new Uplink({
      gateway: checked.gateway,
      clock: time.clock,
      storage: store,
      newId: idFactory(),
      appVersion: 'test',
      onResult: () => undefined,
      onForbidden: (_id, reason) => {
        forbidden = reason;
      },
      onReachability: () => undefined,
      onChange: () => undefined,
    });
    await uplink.init();
    await uplink.add(PARTICIPATION_ID, sample(baseTime));
    expect(await uplink.flush()).toBe('retry');
    time.setNow(baseTime + 59_999);
    expect(await uplink.flush()).toBe('retry');
    expect(forbidden).toBeNull();
    time.setNow(baseTime + 60_000);
    expect(await uplink.flush()).toBe('sent');
    expect(forbidden).toBe('participation.ended');
    expect(uplink.count).toBe(0);
  });

  test('drops reports for a participation rejected with 403 and stops that participation', async () => {
    const store = storage();
    const time = clockAt(baseTime);
    let forbidden: { participationId: string; reasonCode: string } | null = null;
    const checked = checkedGateway(async () => {
      throw new GatewayError(403, 'participation.not-owned');
    });
    const uplink = new Uplink({
      gateway: checked.gateway,
      clock: time.clock,
      storage: store,
      newId: idFactory(),
      appVersion: 'test',
      onResult: () => undefined,
      onForbidden: (participationId, reasonCode) => {
        forbidden = { participationId, reasonCode };
      },
      onReachability: () => undefined,
      onChange: () => undefined,
    });
    await uplink.init();
    await uplink.add(PARTICIPATION_ID, sample(baseTime));

    expect(await uplink.flush()).toBe('sent');
    expect(forbidden).toEqual({
      participationId: PARTICIPATION_ID,
      reasonCode: 'participation.not-owned',
    });
    expect(uplink.count).toBe(0);
    expect(await store.entries('telemetry.report.')).toHaveLength(0);
  });
});

// S10-04: a repeated `batchId` returns the stored result with its old `serverTime` (ICD-001 §2.3 rule 4).
describe('no false clock warning from a repeated batch', () => {
  const MINUTES_2 = 120_000;

  /** An edge that answers each batch with the result stored at `serverNow`; the first answers can be lost. */
  function edge(serverNow: number, lost: number) {
    const stored = new Map<string, FieldBatchResult>();
    let toLose = lost;
    return async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const batch = (await request.json()) as LocationBatch;
      if (!stored.has(batch.batchId))
        stored.set(batch.batchId, {
          ...result(batch),
          serverTime: new Date(serverNow).toISOString(),
        });
      if (toLose-- > 0) throw new TypeError('answer lost');
      return Response.json(stored.get(batch.batchId));
    };
  }

  function setup(serverNow: number, lost: number) {
    const store = storage();
    const clock = clockAt(baseTime);
    const monitor = createClockSkewMonitor(clock.clock);
    const gateway = new HttpFieldGateway({
      baseUrl: 'https://edge.test/',
      getAccessToken: async () => 'field-token',
      fetch: edge(serverNow, lost),
      clockSkew: monitor,
    });
    const open = async () => {
      const uplink = setupUplink(store, gateway, clock.clock);
      await uplink.init();
      return uplink;
    };
    return { clock, monitor, open };
  }

  test('a lost answer retried 2 minutes later shows no warning', async () => {
    const { clock, monitor, open } = setup(baseTime, 1);
    const uplink = await open();
    await uplink.add(PARTICIPATION_ID, sample(baseTime));
    expect(await uplink.flush()).toBe('retry');
    clock.setNow(baseTime + MINUTES_2);
    expect(await uplink.flush()).toBe('sent');
    expect(monitor.state.getSnapshot().skewSec).toBeNull();
  });

  test('the same after an app reload', async () => {
    const { clock, monitor, open } = setup(baseTime, 1);
    const first = await open();
    await first.add(PARTICIPATION_ID, sample(baseTime));
    expect(await first.flush()).toBe('retry');
    clock.setNow(baseTime + MINUTES_2);
    const reloaded = await open();
    expect(await reloaded.flush()).toBe('sent');
    expect(monitor.state.getSnapshot().skewSec).toBeNull();
  });

  test('a first upload with a real skew still warns', async () => {
    const { monitor, open } = setup(baseTime - 45_000, 0);
    const uplink = await open();
    await uplink.add(PARTICIPATION_ID, sample(baseTime));
    expect(await uplink.flush()).toBe('sent');
    expect(monitor.state.getSnapshot().skewSec).toBe(45);
  });

  test('a replayed answer does not clear a correct warning', async () => {
    const { monitor, open } = setup(baseTime, 1);
    const uplink = await open();
    await uplink.add(PARTICIPATION_ID, sample(baseTime));
    expect(await uplink.flush()).toBe('retry');
    monitor.observe(baseTime - 90_000);
    expect(await uplink.flush()).toBe('sent');
    expect(monitor.state.getSnapshot().skewSec).toBe(90);
  });

  test('a pending batch stored without the mark counts as sent', async () => {
    const store = storage();
    const report = {
      seq: 0,
      deviceTime: new Date(baseTime).toISOString(),
      lat: 32,
      lon: 35,
      horizontalAccuracyM: 5,
      positionSource: 'gnss',
    } as const;
    await store.setMany([
      { key: 'telemetry.report.0', value: { participationId: PARTICIPATION_ID, report } },
      {
        key: 'telemetry.pendingBatch',
        value: {
          batchId: '00000000-0000-4000-8000-0000000000ff',
          participationId: PARTICIPATION_ID,
          reports: [report],
        },
      },
    ]);
    const seen: (boolean | undefined)[] = [];
    const gateway = {
      uploadBatch: async (batch: LocationBatch, options?: { repeated?: boolean }) => {
        seen.push(options?.repeated);
        return result(batch);
      },
    } as unknown as FieldGateway;
    const uplink = setupUplink(store, gateway, clockAt(baseTime).clock);
    await uplink.init();
    expect(await uplink.flush()).toBe('sent');
    expect(seen).toEqual([true]);
  });

  test('the new batchId after batch.id-conflict counts as a first upload', async () => {
    const seen: (boolean | undefined)[] = [];
    const gateway = {
      uploadBatch: async (batch: LocationBatch, options?: { repeated?: boolean }) => {
        seen.push(options?.repeated);
        if (seen.length === 1) throw new GatewayError(409, 'batch.id-conflict', {});
        return result(batch);
      },
    } as unknown as FieldGateway;
    const uplink = setupUplink(storage(), gateway, clockAt(baseTime).clock);
    await uplink.init();
    await uplink.add(PARTICIPATION_ID, sample(baseTime));
    expect(await uplink.flush()).toBe('retry');
    expect(await uplink.flush()).toBe('sent');
    expect(seen).toEqual([false, false]);
  });
});
