/** The glowing trail draws along its length in 600 ms and fades out in `--duration-base` (design §5). */
const TRAIL_DRAW_MS = 600;

type Position = readonly [lon: number, lat: number];

const distance = (a: Position, b: Position) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/**
 * The part of a path from its start up to `fraction` of its length (0..1), the last point being
 * interpolated: how the line "draws itself". Lengths are in degrees, which is enough for a fraction.
 */
export function truncatePath(path: readonly Position[], fraction: number): Position[] {
  if (fraction >= 1 || path.length < 2) return [...path];
  const total = path.slice(1).reduce((sum, point, i) => sum + distance(path[i]!, point), 0);
  if (total === 0 || fraction <= 0) return path[0] ? [path[0]] : [];
  let remaining = total * fraction;
  const result: Position[] = [path[0]!];
  for (let i = 1; i < path.length; i += 1) {
    const from = path[i - 1]!;
    const to = path[i]!;
    const length = distance(from, to);
    if (remaining >= length) {
      result.push(to);
      remaining -= length;
    } else {
      const t = length === 0 ? 0 : remaining / length;
      result.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]);
      break;
    }
  }
  return result;
}

/** How much of the trail is drawn `elapsedMs` after it appeared (1 at once under reduced motion). */
export function drawFraction(elapsedMs: number, reducedMotion: boolean): number {
  if (reducedMotion) return 1;
  return Math.min(Math.max(elapsedMs / TRAIL_DRAW_MS, 0), 1);
}

/** Opacity of a trail that is leaving: 1 down to 0 over `fadeMs`; 0 at once under reduced motion. */
export function fadeOpacity(elapsedMs: number, fadeMs: number, reducedMotion: boolean): number {
  if (reducedMotion || fadeMs <= 0) return 0;
  return Math.min(Math.max(1 - elapsedMs / fadeMs, 0), 1);
}
