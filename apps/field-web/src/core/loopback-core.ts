import { createCore } from './create-core';
import type { FieldFixture } from './fixture/field-fixture';
import { demoFixture, replayTracks } from './fixture/demo-fixture';
import { LoopbackFieldGateway } from './gateway/loopback-gateway';
import { FixtureLocationFeed } from './location/fixture-location-feed';
import { type Clock, createScaledClock } from './platform/clock';
import type { DeviceAdapters } from './platform/device';
import type { BooleanSignal } from './platform/signals';
import type { KeyValueStorage } from './platform/storage';
import type { FieldCore } from './types';

export interface LoopbackCoreOptions {
  /** Default: `fixtures/field-demo.json`. */
  fixture?: FieldFixture;
  /** Default: a scaled real clock (the developer panel can speed it up). Tests pass fake timers or their own. */
  clock?: Clock;
  storage?: KeyValueStorage;
  online?: BooleanSignal;
  visibility?: BooleanSignal;
  /** Readiness adapters; default: in-memory fakes. */
  device?: DeviceAdapters;
  /** Replay track name under `fixtures/tracks/`; default the fixture's `track`; null for no location feed. */
  track?: string | null;
  /** Milliseconds between replayed fixes (default 1000). */
  fixIntervalMs?: number;
  appVersion?: string;
  newId?: () => string;
  random?: () => number;
}

/**
 * A core on the `LoopbackFieldGateway` and the field fixture, with the fixture track as location feed: the whole
 * field flow with no backend and no GPS (milestone M1, tests, desk demos).
 */
export function createLoopbackCore(options: LoopbackCoreOptions = {}): FieldCore {
  const fixture = options.fixture ?? demoFixture();
  const clock = options.clock ?? createScaledClock();
  const gateway = new LoopbackFieldGateway({
    fixture,
    clock,
    ...(options.online ? { online: options.online } : {}),
    ...(options.newId ? { newId: options.newId } : {}),
  });
  const trackName = options.track === undefined ? fixture.track : options.track;
  const track = trackName === null ? undefined : replayTracks[trackName];
  if (trackName !== null && !track) throw new Error(`unknown replay track ${trackName}`);
  const core = createCore({
    gateway,
    clock,
    ...(options.storage ? { storage: options.storage } : {}),
    ...(options.online ? { online: options.online } : {}),
    ...(options.visibility ? { visibility: options.visibility } : {}),
    ...(options.device ? { device: options.device } : {}),
    ...(track
      ? {
          location: new FixtureLocationFeed(track, clock, {
            ...(options.fixIntervalMs ? { intervalMs: options.fixIntervalMs } : {}),
          }),
        }
      : {}),
    user: {
      userId: fixture.user.userId,
      displayName: fixture.user.displayName,
      capabilities: fixture.user.capabilities,
    },
    ...(options.appVersion ? { appVersion: options.appVersion } : {}),
    ...(options.newId ? { newId: options.newId } : {}),
    ...(options.random ? { random: options.random } : {}),
  });
  return {
    ...core,
    dispose() {
      core.dispose();
      gateway.dispose();
    },
  };
}
