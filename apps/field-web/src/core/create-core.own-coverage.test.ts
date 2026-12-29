// @vitest-environment node
// S15-04 (#450): the searcher's own coverage on the device, on the loopback gateway (FR-613, FR-610, FR-1008,
// FR-1009; ICD-002 §4.3).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { contractCheckedGateway } from '../test/contracts';
import { createCore } from './create-core';
import { teamLeaderFixture } from './fixture/demo-fixture';
import {
  type FieldGateway,
  GatewayError,
  NetworkError,
  type OwnCoverageArea,
} from './gateway/field-gateway';
import { LoopbackFieldGateway } from './gateway/loopback-gateway';
import { systemClock } from './platform/clock';
import { createSettableSignal } from './platform/signals';
import { createMemoryStorage } from './platform/storage';
import type { FieldCore } from './types';

const fixture = teamLeaderFixture();
const EXERCISE = fixture.incidents[0]!.incident.incidentId;

const AREA: OwnCoverageArea = {
  quality: 'normal',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [35, 31],
        [35.001, 31],
        [35.001, 31.001],
        [35, 31],
      ],
    ],
  },
};

let loopback: LoopbackFieldGateway;
let answer: () => Promise<{ items: OwnCoverageArea[] }>;
let reads: number;
let core: FieldCore;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-29T09:00:00.000Z') });
  loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
  reads = 0;
  answer = () => Promise.resolve({ items: [AREA] });
  const gateway: FieldGateway = {
    ...contractCheckedGateway(loopback).gateway,
    getOwnCoverage: () => {
      reads += 1;
      return answer();
    },
  };
  core = createCore({
    gateway,
    clock: systemClock,
    storage: createMemoryStorage(),
    visibility: createSettableSignal(true),
    user: {
      userId: fixture.user.userId,
      displayName: fixture.user.displayName,
      capabilities: fixture.user.capabilities,
    },
    random: () => 0.5,
  });
});

afterEach(() => {
  core.dispose();
  loopback.dispose();
  vi.useRealTimers();
});

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const coverage = () => core.stores.mapData.getSnapshot().ownCoverage;

async function join(): Promise<void> {
  await core.ready;
  await core.signIn();
  await core.refreshIncidents();
  core.selectIncident(EXERCISE);
  core.acceptDataNotice();
  expect(await core.join()).toEqual({ ok: true });
  await advance(6000);
}

describe('own coverage (FR-613)', () => {
  test('is read at most every 15 s and shown on the map', async () => {
    await join();
    expect(coverage()).toEqual([AREA]);

    const before = reads;
    await advance(60_000);
    expect(reads - before).toBeGreaterThanOrEqual(1);
    expect(reads - before).toBeLessThanOrEqual(4);
  });

  test('a failed read keeps the last answer: offline and a server error', async () => {
    await join();
    for (const error of [new NetworkError(), new GatewayError(503, 'server.unavailable')]) {
      answer = () => Promise.reject(error);
      await advance(60_000);
      expect(coverage()).toEqual([AREA]);
    }
  });

  test.each(['incident.disconnected', 'participation.terminal'])(
    'the refusal %s takes the coverage away (FR-1008, FR-1009)',
    async (reason) => {
      await join();
      answer = () => Promise.reject(new GatewayError(422, reason));
      await advance(60_000);
      expect(coverage()).toEqual([]);
    },
  );

  test('nothing is left after a check-out, also when an answer arrives late', async () => {
    await join();
    let release: (value: { items: OwnCoverageArea[] }) => void = () => {};
    answer = () => new Promise((resolve) => (release = resolve));
    await advance(60_000);

    await core.checkOut();
    await advance(60_000);
    release({ items: [AREA] });
    await advance(1000);
    expect(coverage()).toEqual([]);
  });
});
