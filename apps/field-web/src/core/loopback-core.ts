import { createCore } from './create-core';
import type { FieldFixture } from './fixture/field-fixture';
import { demoFixture, replayTracks } from './fixture/demo-fixture';
import { LoopbackFieldGateway } from './gateway/loopback-gateway';
import type { LocationProvider } from './location/location-provider';
import { ReplayLocationProvider } from './location/replay-location-provider';
import { type Clock, createScaledClock } from './platform/clock';
import type { DeviceAdapters } from './platform/device';
import type { BooleanSignal } from './platform/signals';
import type { KeyValueStorage } from './platform/storage';
import type { SessionProvider } from './session/session-provider';
import type { ClockSkewMonitor } from './clock-skew';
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
  /**
   * The location source. Default: the fixture track (`track`) replayed by a `ReplayLocationProvider`. The app's
   * default core passes the browser's GNSS here when `VITE_FIELD_LOCATION=gnss`.
   */
  location?: LocationProvider;
  /** Replay track name under `fixtures/tracks/`; default the fixture's `track`; null for no location source. */
  track?: string | null;
  /** Milliseconds between replayed fixes (default 1000). */
  fixIntervalMs?: number;
  /** The sign-in; default the fixture user. The app's default core passes Keycloak when `VITE_FIELD_AUTH=keycloak`. */
  session?: SessionProvider;
  /** The clock skew seen in server answers (S9-07); the app's default core feeds it from `/v1/me`. */
  clockSkew?: ClockSkewMonitor;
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
  const location =
    options.location ??
    (track
      ? new ReplayLocationProvider(track, clock, {
          ...(options.fixIntervalMs ? { intervalMs: options.fixIntervalMs } : {}),
        })
      : undefined);
  const core = createCore({
    gateway,
    clock,
    ...(options.storage ? { storage: options.storage } : {}),
    ...(options.online ? { online: options.online } : {}),
    ...(options.visibility ? { visibility: options.visibility } : {}),
    ...(options.device ? { device: options.device } : {}),
    ...(location ? { location } : {}),
    ...(options.session ? { session: options.session } : {}),
    ...(options.clockSkew ? { clockSkew: options.clockSkew } : {}),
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
