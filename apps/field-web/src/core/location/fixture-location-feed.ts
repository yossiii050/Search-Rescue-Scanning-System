import type { Clock, TimerHandle } from '../platform/clock';
import type { LocationFeed, LocationFeedListener, LocationSample } from './location-feed';

/** A replay track (format of `tools/field-tracks/track.schema.json`, binding for S8-03). */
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

export interface FixtureLocationFeedOptions {
  /** Milliseconds between emitted fixes (the track is interpolated between its points). Default 1000. */
  intervalMs?: number;
  /** Time to the first fix after start, like a GPS warm-up. Default 1000. */
  firstFixAfterMs?: number;
}

/**
 * Desk-demo location feed: replays a recorded track at one fix per `intervalMs`, interpolated between the track's
 * points, forth and back without end (no jump at the end). Lets the UI show an own dot, track, and accuracy with no
 * GPS. Replaced by `ReplayLocationProvider` in S8-03.
 */
export class FixtureLocationFeed implements LocationFeed {
  private timer: TimerHandle | undefined;
  private listener: LocationFeedListener | undefined;
  private startedAt = 0;
  private readonly intervalMs: number;
  private readonly firstFixAfterMs: number;

  constructor(
    private readonly track: ReplayTrack,
    private readonly clock: Clock,
    options: FixtureLocationFeedOptions = {},
  ) {
    if (track.fixes.length === 0) throw new Error(`track ${track.name} has no fixes`);
    this.intervalMs = options.intervalMs ?? 1000;
    this.firstFixAfterMs = options.firstFixAfterMs ?? 1000;
  }

  start(listener: LocationFeedListener): void {
    this.stop();
    this.listener = listener;
    this.startedAt = this.clock.now();
    listener.onStatus('waiting-for-fix');
    this.schedule(this.firstFixAfterMs, true);
  }

  stop(): void {
    if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
    this.timer = undefined;
    this.listener = undefined;
  }

  private schedule(ms: number, first = false): void {
    this.timer = this.clock.setTimeout(() => {
      const listener = this.listener;
      if (!listener) return;
      if (first) listener.onStatus('ok');
      listener.onSample(this.sampleAt(this.clock.now()));
      this.schedule(this.intervalMs);
    }, ms);
  }

  /** The interpolated fix at a given time, playing the track forth and back. */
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

function toSample(fix: ReplayTrack['fixes'][number], now: number): LocationSample {
  return {
    deviceTime: now,
    lat: fix.lat,
    lon: fix.lon,
    accuracyM: fix.accuracyM,
    ...(fix.speedMps === undefined ? {} : { speedMps: fix.speedMps }),
    ...(fix.headingDeg === undefined ? {} : { headingDeg: fix.headingDeg }),
  };
}
