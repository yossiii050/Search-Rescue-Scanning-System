// @vitest-environment node
// S8-03: the browser's GNSS behind the LocationProvider interface (ADR-0011 §3, ADR-0026 rule 3), on a fake
// `navigator.geolocation`; the core on top of it (settling, wake lock); the same batches as a replayed track (AC 2).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { LocationStatus } from '../codes';
import { createCore } from '../create-core';
import { demoFixture, replayTracks } from '../fixture/demo-fixture';
import { LoopbackFieldGateway } from '../gateway/loopback-gateway';
import { systemClock } from '../platform/clock';
import { createSettableSignal } from '../platform/signals';
import { createMemoryWakeLock, createWakeLock, type WakeLockApi } from '../platform/wake-lock';
import type { FieldCore } from '../types';
import { BrowserGeolocationProvider, type GeolocationApi } from './browser-geolocation-provider';
import type { LocationSample } from './location-feed';
import type { HiddenInterval } from './location-provider';
import { ReplayLocationProvider, type ReplayTrack } from './replay-location-provider';

interface FakeFix {
  timestamp: number;
  lat: number;
  lon: number;
  accuracy: number;
  speed?: number | null;
  heading?: number | null;
  altitude?: number | null;
}

interface Watch {
  success: PositionCallback;
  error: PositionErrorCallback | null | undefined;
  options: PositionOptions | undefined;
}

/** `navigator.geolocation` as the tests drive it: fixes and errors are pushed to every open watch. */
class FakeGeolocation implements GeolocationApi {
  readonly watches = new Map<number, Watch>();
  private nextId = 1;

  watchPosition(
    success: PositionCallback,
    error?: PositionErrorCallback | null,
    options?: PositionOptions,
  ): number {
    const id = this.nextId++;
    this.watches.set(id, { success, error, options });
    return id;
  }

  clearWatch(id: number): void {
    this.watches.delete(id);
  }

  emit(fix: FakeFix): void {
    const position = {
      timestamp: fix.timestamp,
      coords: {
        latitude: fix.lat,
        longitude: fix.lon,
        accuracy: fix.accuracy,
        speed: fix.speed ?? null,
        heading: fix.heading ?? null,
        altitude: fix.altitude ?? null,
        altitudeAccuracy: null,
      },
    } as unknown as GeolocationPosition;
    for (const watch of [...this.watches.values()]) watch.success(position);
  }

  fail(code: 1 | 2 | 3): void {
    const error = {
      code,
      message: 'fake',
      PERMISSION_DENIED: 1,
      POSITION_UNAVAILABLE: 2,
      TIMEOUT: 3,
    } as GeolocationPositionError;
    for (const watch of [...this.watches.values()]) watch.error?.(error);
  }
}

const T0 = Date.parse('2026-12-07T08:00:00.000Z');
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('BrowserGeolocationProvider', () => {
  let geolocation: FakeGeolocation;
  let visible: ReturnType<typeof createSettableSignal>;
  let wakeLock: ReturnType<typeof createMemoryWakeLock>;
  let provider: BrowserGeolocationProvider;
  let samples: LocationSample[];
  let statuses: LocationStatus[];
  let intervals: HiddenInterval[];

  beforeEach(() => {
    geolocation = new FakeGeolocation();
    visible = createSettableSignal(true);
    wakeLock = createMemoryWakeLock();
    provider = new BrowserGeolocationProvider({
      geolocation,
      clock: systemClock,
      visibility: visible,
      wakeLock,
    });
    samples = [];
    statuses = [];
    intervals = [];
    provider.start({
      onSample: (sample) => samples.push(sample),
      onStatus: (status) => statuses.push(status),
      onHiddenInterval: (interval) => intervals.push(interval),
    });
  });

  afterEach(() => provider.stop());

  test('watches with high accuracy and no cached fixes; waits for the first fix', () => {
    expect([...geolocation.watches.values()][0]!.options).toEqual({
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 30_000,
    });
    expect(statuses).toEqual(['waiting-for-fix']);
  });

  test('a burst with the same device timestamp passes on one fix, the most accurate', async () => {
    geolocation.emit({ timestamp: T0, lat: 32.1, lon: 34.8, accuracy: 30 });
    geolocation.emit({ timestamp: T0, lat: 32.2, lon: 34.9, accuracy: 12 });
    geolocation.emit({ timestamp: T0, lat: 32.3, lon: 35.0, accuracy: 20 });
    expect(samples).toEqual([]);
    await advance(250);
    expect(samples).toEqual([{ deviceTime: T0, lat: 32.2, lon: 34.9, accuracyM: 12 }]);
    expect(statuses).toEqual(['waiting-for-fix', 'ok']);
  });

  test('a newer timestamp flushes the pending fix; older or repeated timestamps are dropped', async () => {
    geolocation.emit({ timestamp: T0, lat: 32.1, lon: 34.8, accuracy: 10 });
    geolocation.emit({ timestamp: T0 + 1000, lat: 32.2, lon: 34.8, accuracy: 10 });
    expect(samples.map((s) => s.deviceTime)).toEqual([T0]);
    await advance(250);
    geolocation.emit({ timestamp: T0 + 500, lat: 32.0, lon: 34.0, accuracy: 3 }); // late, bursty delivery
    geolocation.emit({ timestamp: T0 + 1000, lat: 32.0, lon: 34.0, accuracy: 3 });
    await advance(250);
    expect(samples.map((s) => s.deviceTime)).toEqual([T0, T0 + 1000]);
  });

  test('maps speed, heading and altitude; leaves out null and NaN (iOS heading at rest)', async () => {
    geolocation.emit({
      timestamp: T0,
      lat: 32.1,
      lon: 34.8,
      accuracy: 5,
      speed: 1.2,
      heading: Number.NaN,
      altitude: 41,
    });
    await advance(250);
    expect(samples).toEqual([
      { deviceTime: T0, lat: 32.1, lon: 34.8, accuracyM: 5, speedMps: 1.2, altitudeM: 41 },
    ]);
  });

  test('permission denied: status denied and the watch is closed', () => {
    geolocation.fail(1);
    expect(statuses.at(-1)).toBe('denied');
    expect(geolocation.watches.size).toBe(0);
  });

  test('timeout: status timeout, the watch keeps trying and the next fix is ok', async () => {
    geolocation.fail(3);
    expect(statuses.at(-1)).toBe('timeout');
    expect(geolocation.watches.size).toBe(1);
    geolocation.emit({ timestamp: T0, lat: 32.1, lon: 34.8, accuracy: 5 });
    await advance(250);
    expect(statuses.at(-1)).toBe('ok');
  });

  test('no geolocation in the browser: unavailable', () => {
    const none = new BrowserGeolocationProvider({
      geolocation: null,
      clock: systemClock,
      visibility: visible,
    });
    const seen: LocationStatus[] = [];
    none.start({ onSample: () => undefined, onStatus: (status) => seen.push(status) });
    expect(seen).toEqual(['unavailable']);
  });

  test('holds the wake lock only while collecting', () => {
    expect(wakeLock.get()).toBe('inactive');
    provider.setCollecting(true);
    expect(wakeLock.get()).toBe('active');
    provider.setCollecting(false);
    expect(wakeLock.get()).toBe('inactive');
    provider.setCollecting(true);
    provider.stop();
    expect(wakeLock.get()).toBe('inactive');
  });

  test('hidden while collecting: the interval is recorded and the wake lock is reacquired on return', async () => {
    provider.setCollecting(true);
    const requests = wakeLock.requests;
    visible.set(false);
    wakeLock.systemRelease(); // what the system does to a hidden page
    await advance(42_000);
    visible.set(true);
    expect(intervals).toEqual([{ start: T0, end: T0 + 42_000 }]);
    expect(provider.hiddenIntervals).toEqual(intervals);
    expect(wakeLock.requests).toBe(requests + 1);
    expect(wakeLock.get()).toBe('active');
  });

  test('hidden while not collecting: the interval is recorded, no wake lock is taken', async () => {
    visible.set(false);
    await advance(1000);
    visible.set(true);
    expect(intervals).toHaveLength(1);
    expect(wakeLock.requests).toBe(0);
  });
});

describe('screen wake lock adapter', () => {
  function fakeApi() {
    let releaseListener: (() => void) | undefined;
    const sentinel = {
      released: false,
      release: vi.fn(() => {
        sentinel.released = true;
        releaseListener?.();
        return Promise.resolve();
      }),
      addEventListener: (_type: 'release', listener: () => void) => {
        releaseListener = listener;
      },
    };
    const api: WakeLockApi = { request: vi.fn(() => Promise.resolve(sentinel)) };
    return { api, sentinel, systemRelease: () => sentinel.release() };
  }

  test('without the API: unsupported, requests do nothing', async () => {
    const lock = createWakeLock(undefined);
    await lock.request();
    expect(lock.get()).toBe('unsupported');
  });

  test('active after a request, inactive when the system releases it, again active on the next request', async () => {
    const { api, sentinel, systemRelease } = fakeApi();
    const lock = createWakeLock(api);
    await lock.request();
    expect(lock.get()).toBe('active');
    await lock.request(); // already held: no second request
    expect(api.request).toHaveBeenCalledTimes(1);
    await systemRelease();
    expect(lock.get()).toBe('inactive');
    sentinel.released = false;
    await lock.request();
    expect(lock.get()).toBe('active');
    expect(api.request).toHaveBeenCalledTimes(2);
  });

  test('a release while the request is in flight lets the lock go when it arrives', async () => {
    const { api, sentinel } = fakeApi();
    const lock = createWakeLock(api);
    const requested = lock.request();
    await lock.release();
    await requested;
    expect(sentinel.release).toHaveBeenCalled();
    expect(lock.get()).toBe('inactive');
  });
});

describe('the core on the browser provider', () => {
  const fixture = demoFixture();
  const USER = { userId: 'u1', displayName: 'Noa Levi', capabilities: fixture.user.capabilities };
  const EXERCISE = fixture.incidents[0]!.incident.incidentId;
  let loopback: LoopbackFieldGateway;
  let core: FieldCore;
  let geolocation: FakeGeolocation;
  let wakeLock: ReturnType<typeof createMemoryWakeLock>;

  beforeEach(() => {
    loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
    geolocation = new FakeGeolocation();
    wakeLock = createMemoryWakeLock();
    core = createCore({
      gateway: loopback,
      clock: systemClock,
      location: new BrowserGeolocationProvider({
        geolocation,
        clock: systemClock,
        visibility: createSettableSignal(true),
        wakeLock,
      }),
      user: USER,
    });
  });

  afterEach(() => {
    core.dispose();
    loopback.dispose();
  });

  async function scanning(): Promise<void> {
    await core.signIn();
    await core.refreshIncidents();
    core.selectIncident(EXERCISE);
    core.acceptDataNotice();
    expect(await core.join()).toEqual({ ok: true });
    await advance(6000);
    expect(await core.startScan()).toEqual({ ok: true });
    await advance(12_000);
  }

  const fix = async (accuracy: number) => {
    geolocation.emit({ timestamp: Date.now(), lat: 32.08, lon: 34.78, accuracy });
    await advance(300);
  };

  test('settling: on while the accuracy is worse than the downlink threshold, off again when it is not', async () => {
    await scanning();
    const threshold = core.stores.collection.getSnapshot().config!.lowAccuracyThresholdM;
    await fix(threshold + 15);
    expect(core.stores.collection.getSnapshot()).toMatchObject({
      settling: true,
      accuracyM: threshold + 15,
    });
    expect(core.stores.mapData.getSnapshot().ownPosition?.lowAccuracy).toBe(true);
    await fix(threshold);
    expect(core.stores.collection.getSnapshot().settling).toBe(false);
    await fix(threshold / 4);
    expect(core.stores.collection.getSnapshot().settling).toBe(false);
  });

  test('the wake lock is held while scanning and let go on pause', async () => {
    await scanning();
    expect(wakeLock.get()).toBe('active');
    expect(await core.pause()).toEqual({ ok: true });
    expect(wakeLock.get()).toBe('inactive');
    expect(await core.resume()).toEqual({ ok: true });
    expect(wakeLock.get()).toBe('active');
  });

  test('denied and timeout reach collection.location; enabling again after a denial watches again', async () => {
    expect(await core.enableLocation()).toEqual({ ok: true });
    geolocation.fail(3);
    expect(core.stores.collection.getSnapshot().location).toBe('timeout');
    geolocation.fail(1);
    expect(core.stores.collection.getSnapshot().location).toBe('denied');
    expect(core.stores.readiness.getSnapshot().locationPermission).toBe('denied');
    expect(geolocation.watches.size).toBe(0);
    expect(await core.enableLocation()).toEqual({ ok: true });
    expect(geolocation.watches.size).toBe(1);
    expect(core.stores.collection.getSnapshot().location).toBe('waiting-for-fix');
  });
});

describe('S8-03 AC 2: the same fixes give the same batches from the browser and from a replay', () => {
  const fixture = demoFixture();
  const USER = { userId: 'u1', displayName: 'Noa Levi', capabilities: fixture.user.capabilities };
  const EXERCISE = fixture.incidents[0]!.incident.incidentId;
  // A 1 Hz walk, as a phone records it (the fixture tracks are sparse waypoints).
  const start = replayTracks['lane-sweep']!.fixes[0]!;
  const track: ReplayTrack = {
    formatVersion: 1,
    name: 'walk-1hz',
    source: 'test',
    fixes: Array.from({ length: 120 }, (_, i) => ({
      t: i * 1000,
      lat: start.lat + i * 0.00001,
      lon: start.lon + i * 0.000004,
      accuracyM: 4 + (i % 7),
      speedMps: 1.2,
      ...(i % 3 === 0 ? {} : { headingDeg: 20 }),
    })),
  };

  /** A browser that delivers the track's fixes at their own times, from the moment the watch starts. */
  function geolocationPlaying(fixes: ReplayTrack['fixes']): GeolocationApi {
    const timers: ReturnType<typeof setTimeout>[] = [];
    return {
      watchPosition(success) {
        const start = Date.now();
        const t0 = fixes[0]!.t;
        for (const f of fixes) {
          const timestamp = start + (f.t - t0);
          timers.push(
            setTimeout(
              () =>
                success({
                  timestamp,
                  coords: {
                    latitude: f.lat,
                    longitude: f.lon,
                    accuracy: f.accuracyM,
                    speed: f.speedMps ?? null,
                    heading: f.headingDeg ?? null,
                    altitude: f.altitudeM ?? null,
                    altitudeAccuracy: null,
                  },
                } as unknown as GeolocationPosition),
              f.t - t0,
            ),
          );
        }
        return 1;
      },
      clearWatch() {
        for (const timer of timers) clearTimeout(timer);
      },
    };
  }

  async function uploadedReports(source: 'browser' | 'replay'): Promise<unknown[]> {
    vi.setSystemTime(T0);
    const loopback = new LoopbackFieldGateway({ fixture, clock: systemClock });
    const reports: unknown[] = [];
    let id = 0;
    const core = createCore({
      gateway: new Proxy(loopback, {
        get(target, property) {
          if (property === 'uploadBatch')
            return (batch: Parameters<typeof loopback.uploadBatch>[0]) => {
              reports.push(...batch.reports);
              return target.uploadBatch(batch);
            };
          const value: unknown = Reflect.get(target, property, target);
          return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
        },
      }),
      clock: systemClock,
      location:
        source === 'browser'
          ? new BrowserGeolocationProvider({
              geolocation: geolocationPlaying(track.fixes),
              clock: systemClock,
              visibility: createSettableSignal(true),
            })
          : new ReplayLocationProvider(track, systemClock, { playback: 'track', speed: 1 }),
      user: USER,
      newId: () => `00000000-0000-4000-8000-${String(++id).padStart(12, '0')}`,
      random: () => 0.5,
    });
    await core.signIn();
    await core.refreshIncidents();
    core.selectIncident(EXERCISE);
    core.acceptDataNotice();
    expect(await core.join()).toEqual({ ok: true });
    // Between two fixes, so the browser's short wait for a same-timestamp burst does not decide the first sample.
    await advance(6500);
    expect(await core.startScan()).toEqual({ ok: true });
    await advance(90_000);
    core.dispose();
    loopback.dispose();
    return reports;
  }

  test('identical reports, in the same order', async () => {
    const fromReplay = await uploadedReports('replay');
    const fromBrowser = await uploadedReports('browser');
    expect(fromReplay.length).toBeGreaterThan(10);
    expect(fromBrowser).toEqual(fromReplay);
  });
});
