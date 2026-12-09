import type { LocationStatus } from '../codes';
import type { Clock, TimerHandle } from '../platform/clock';
import type { BooleanSignal } from '../platform/signals';
import type { ScreenWakeLock } from '../platform/wake-lock';
import type { LocationSample } from './location-feed';
import type { HiddenInterval, LocationListener, LocationProvider } from './location-provider';

/** The part of the browser's `navigator.geolocation` the provider uses (a fake in tests). */
export type GeolocationApi = Pick<Geolocation, 'watchPosition' | 'clearWatch'>;

export interface BrowserGeolocationProviderOptions {
  /** `navigator.geolocation`, or null where the browser has none (status `unavailable`). */
  geolocation: GeolocationApi | null;
  clock: Clock;
  /** Page visibility: hidden intervals are recorded and the wake lock is reacquired on return. */
  visibility: BooleanSignal;
  /** Held while the core collects (ADR-0026 rule 3); none: the screen may sleep. */
  wakeLock?: ScreenWakeLock;
  /**
   * The browser's `timeout` for a fix: after it the status is `timeout` and the watch keeps trying. A technical
   * value of the provider, not an incident setting. Default 30 s.
   */
  fixTimeoutMs?: number;
  /**
   * Fixes with the same device timestamp arrive in bursts (findings: cached fixes at warm-up). The provider waits
   * this long for more fixes of the same timestamp and passes on the most accurate one. Default 250 ms.
   */
  sameTimestampWindowMs?: number;
}

const PERMISSION_DENIED = 1;
const TIMEOUT = 3;

/**
 * The phone's GNSS through the browser (ADR-0026 rule 3): `watchPosition` with high accuracy; one fix per device
 * timestamp, the most accurate (spike finding); fixes older than the last one passed on are dropped (bursty
 * delivery). Holds the screen wake lock while the core collects and requests it again each time the page is
 * visible (the system releases it when hidden). Records the intervals the page was hidden (rule 7).
 */
export class BrowserGeolocationProvider implements LocationProvider {
  private listener: LocationListener | undefined;
  private watchId: number | null = null;
  private pending: LocationSample | null = null;
  private pendingTimer: TimerHandle | undefined;
  private lastPassedTime = Number.NEGATIVE_INFINITY;
  private status: LocationStatus = 'off';
  private collecting = false;
  private hiddenSince: number | null = null;
  private unsubscribeVisibility: (() => void) | undefined;
  private readonly intervals: HiddenInterval[] = [];
  private readonly fixTimeoutMs: number;
  private readonly windowMs: number;

  constructor(private readonly options: BrowserGeolocationProviderOptions) {
    this.fixTimeoutMs = options.fixTimeoutMs ?? 30_000;
    this.windowMs = options.sameTimestampWindowMs ?? 250;
  }

  /** Every interval the page was hidden while the provider ran, oldest first. */
  get hiddenIntervals(): readonly HiddenInterval[] {
    return this.intervals;
  }

  start(listener: LocationListener): void {
    this.stop();
    this.listener = listener;
    const geolocation = this.options.geolocation;
    if (!geolocation) {
      this.setStatus('unavailable');
      return;
    }
    this.setStatus('waiting-for-fix');
    this.unsubscribeVisibility = this.options.visibility.subscribe(() => this.onVisibility());
    if (!this.options.visibility.get()) this.hiddenSince = this.options.clock.now();
    this.watchId = geolocation.watchPosition(
      (position) => this.onPosition(position),
      (error) => this.onError(error),
      { enableHighAccuracy: true, maximumAge: 0, timeout: this.fixTimeoutMs },
    );
  }

  stop(): void {
    if (this.watchId !== null) this.options.geolocation?.clearWatch(this.watchId);
    this.watchId = null;
    if (this.pendingTimer !== undefined) this.options.clock.clearTimeout(this.pendingTimer);
    this.pendingTimer = undefined;
    this.pending = null;
    this.unsubscribeVisibility?.();
    this.unsubscribeVisibility = undefined;
    this.hiddenSince = null;
    this.listener = undefined;
    this.status = 'off';
    this.setCollecting(false);
  }

  setCollecting(collecting: boolean): void {
    this.collecting = collecting;
    const wakeLock = this.options.wakeLock;
    if (!wakeLock) return;
    if (collecting && this.options.visibility.get()) void wakeLock.request();
    if (!collecting) void wakeLock.release(); // also cancels a request still in flight
  }

  private onVisibility(): void {
    const now = this.options.clock.now();
    if (!this.options.visibility.get()) {
      this.hiddenSince ??= now;
      return;
    }
    if (this.hiddenSince !== null) {
      const interval = { start: this.hiddenSince, end: now };
      this.hiddenSince = null;
      this.intervals.push(interval);
      this.listener?.onHiddenInterval?.(interval);
    }
    // The system released the wake lock while hidden: take it again (findings, ADR-0026 rule 3).
    if (this.collecting) void this.options.wakeLock?.request();
  }

  private onPosition(position: GeolocationPosition): void {
    if (!this.listener) return;
    const sample = toSample(position);
    if (!sample || sample.deviceTime <= this.lastPassedTime) return;
    const pending = this.pending;
    if (pending && pending.deviceTime === sample.deviceTime) {
      if (sample.accuracyM < pending.accuracyM) this.pending = sample;
      return;
    }
    if (pending) this.flush();
    this.pending = sample;
    this.pendingTimer = this.options.clock.setTimeout(() => this.flush(), this.windowMs);
  }

  private flush(): void {
    if (this.pendingTimer !== undefined) this.options.clock.clearTimeout(this.pendingTimer);
    this.pendingTimer = undefined;
    const sample = this.pending;
    this.pending = null;
    if (!sample || !this.listener) return;
    this.lastPassedTime = sample.deviceTime;
    this.setStatus('ok');
    this.listener.onSample(sample);
  }

  private onError(error: GeolocationPositionError): void {
    if (error.code === PERMISSION_DENIED) {
      // The watch ends for good; `enableLocation()` after a settings change starts a new one.
      if (this.watchId !== null) this.options.geolocation?.clearWatch(this.watchId);
      this.watchId = null;
      this.setStatus('denied');
      return;
    }
    // TIMEOUT: no fix in time, the watch keeps trying. POSITION_UNAVAILABLE: no source right now.
    this.setStatus(error.code === TIMEOUT ? 'timeout' : 'unavailable');
  }

  private setStatus(status: LocationStatus): void {
    if (status === this.status) return;
    this.status = status;
    this.listener?.onStatus(status);
  }
}

const finite = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** Browser position to the core's fix; missing or NaN optional values are left out (iOS heading NaN at rest). */
function toSample(position: GeolocationPosition): LocationSample | null {
  const c = position.coords;
  if (!finite(c.latitude) || !finite(c.longitude) || !finite(c.accuracy)) return null;
  return {
    deviceTime: position.timestamp,
    lat: c.latitude,
    lon: c.longitude,
    accuracyM: c.accuracy,
    ...(finite(c.speed) ? { speedMps: c.speed } : {}),
    ...(finite(c.heading) ? { headingDeg: c.heading } : {}),
    ...(finite(c.altitude) ? { altitudeM: c.altitude } : {}),
  };
}
