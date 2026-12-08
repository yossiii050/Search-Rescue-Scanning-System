import type { Clock, TimerHandle } from '../platform/clock';
import type { LocationSample } from './location-feed';
import type { LocationListener, LocationProvider } from './location-provider';

/**
 * A replay track: the coverage-lab JSON format of the spike as `tools/field-tracks` writes it
 * (`tools/field-tracks/track.schema.json`, binding for S8-03). `t` is ms from the start, ascending.
 */
export interface ReplayTrack {
  readonly formatVersion: 1;
  readonly name: string;
  readonly source: string;
  readonly fixes: readonly {
    readonly t: number;
    readonly lat: number;
    readonly lon: number;
    readonly accuracyM: number;
    readonly speedMps?: number;
    readonly headingDeg?: number;
    readonly altitudeM?: number;
  }[];
}

type TrackFix = ReplayTrack['fixes'][number];

export interface ReplayLocationProviderOptions {
  /**
   * `loop` (default): desk demo, one fix per `intervalMs`, interpolated between the track's points, forth and back
   * without end. `track`: plays the recorded fixes once, each at its own time divided by `speed`, with device times
   * `start + t` (the track's own spacing, so the pipeline samples it as recorded).
   */
  playback?: 'track' | 'loop';
  /** `track` playback: 1 = real time (default), 10 = ten times faster. */
  speed?: number;
  /** `loop` playback: milliseconds between emitted fixes (default 1000). */
  intervalMs?: number;
  /** Time to the first fix after start, like a GPS warm-up (default 1000 for `loop`, 0 for `track`). */
  firstFixAfterMs?: number;
}

/**
 * Plays a recorded track as a `LocationProvider` (ADR-0011 §3, ADR-0026 rule 3): tests, desk demos, and the
 * developer panel see the same fixes as from the browser, with no GPS. Holds no wake lock.
 */
export class ReplayLocationProvider implements LocationProvider {
  private timer: TimerHandle | undefined;
  private listener: LocationListener | undefined;
  private startedAt = 0;
  private next = 0;
  private readonly playback: 'track' | 'loop';
  private readonly speed: number;
  private readonly intervalMs: number;
  private readonly firstFixAfterMs: number;

  constructor(
    private readonly track: ReplayTrack,
    private readonly clock: Clock,
    options: ReplayLocationProviderOptions = {},
  ) {
    if (track.fixes.length === 0) throw new Error(`track ${track.name} has no fixes`);
    this.playback = options.playback ?? 'loop';
    this.speed = options.speed ?? 1;
    if (!(this.speed > 0)) throw new RangeError('speed must be positive');
    this.intervalMs = options.intervalMs ?? 1000;
    this.firstFixAfterMs = options.firstFixAfterMs ?? (this.playback === 'loop' ? 1000 : 0);
  }

  start(listener: LocationListener): void {
    this.stop();
    this.listener = listener;
    this.startedAt = this.clock.now();
    this.next = 0;
    listener.onStatus('waiting-for-fix');
    if (this.playback === 'loop') this.scheduleLoop(this.firstFixAfterMs, true);
    else this.scheduleTrack();
  }

  stop(): void {
    if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
    this.timer = undefined;
    this.listener = undefined;
  }

  setCollecting(): void {
    // A replay keeps no screen on.
  }

  private scheduleTrack(): void {
    const fixes = this.track.fixes;
    const fix = fixes[this.next];
    if (!fix) return; // the track ended: the last position stays, no more fixes
    const t = fix.t - fixes[0]!.t;
    const due = this.startedAt + this.firstFixAfterMs + t / this.speed;
    this.timer = this.clock.setTimeout(
      () => {
        const listener = this.listener;
        if (!listener) return;
        if (this.next === 0) listener.onStatus('ok');
        this.next += 1;
        listener.onSample(toSample(fix, this.startedAt + this.firstFixAfterMs + t));
        this.scheduleTrack();
      },
      Math.max(0, due - this.clock.now()),
    );
  }

  private scheduleLoop(ms: number, first = false): void {
    this.timer = this.clock.setTimeout(() => {
      const listener = this.listener;
      if (!listener) return;
      if (first) listener.onStatus('ok');
      listener.onSample(this.sampleAt(this.clock.now()));
      this.scheduleLoop(this.intervalMs);
    }, ms);
  }

  /** `loop` playback: the interpolated fix at a given time, playing the track forth and back. */
  sampleAt(now: number): LocationSample {
    const fixes = this.track.fixes;
    const first = fixes[0]!;
    const last = fixes.at(-1)!;
    const duration = last.t - first.t;
    const elapsed = Math.max(0, now - this.startedAt - this.firstFixAfterMs);
    if (duration <= 0 || fixes.length === 1) return toSample(first, now);
    const lap = Math.floor(elapsed / duration);
    const into = elapsed % duration;
    const backwards = lap % 2 === 1;
    const t = first.t + (backwards ? duration - into : into);
    const index = Math.max(
      0,
      fixes.findIndex((fix) => fix.t > t),
    );
    const b = fixes[index === 0 ? fixes.length - 1 : index]!;
    const a = fixes[index === 0 ? fixes.length - 2 : index - 1]!;
    const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
    const mix = (x: number, y: number) => x + (y - x) * f;
    const heading = a.headingDeg ?? b.headingDeg;
    return {
      deviceTime: now,
      lat: mix(a.lat, b.lat),
      lon: mix(a.lon, b.lon),
      accuracyM: mix(a.accuracyM, b.accuracyM),
      ...(a.speedMps === undefined ? {} : { speedMps: a.speedMps }),
      ...(heading === undefined ? {} : { headingDeg: backwards ? (heading + 180) % 360 : heading }),
    };
  }
}

function toSample(fix: TrackFix, deviceTime: number): LocationSample {
  return {
    deviceTime,
    lat: fix.lat,
    lon: fix.lon,
    accuracyM: fix.accuracyM,
    ...(fix.speedMps === undefined ? {} : { speedMps: fix.speedMps }),
    ...(fix.headingDeg === undefined ? {} : { headingDeg: fix.headingDeg }),
    ...(fix.altitudeM === undefined ? {} : { altitudeM: fix.altitudeM }),
  };
}
