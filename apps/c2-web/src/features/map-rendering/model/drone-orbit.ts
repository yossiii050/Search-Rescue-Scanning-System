/** Pitch of the "drone" camera of the teaser: a low oblique view (design §3.8). */
export const DRONE_PITCH_DEG = 75;
/** One full turn of the orbit, in milliseconds. */
export const ORBIT_PERIOD_MS = 120_000;

/** Bearing of the orbiting camera `elapsedMs` after it started; a still view under reduced motion. */
export function orbitBearing(elapsedMs: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  const turns = Math.max(elapsedMs, 0) / ORBIT_PERIOD_MS;
  return (turns - Math.floor(turns)) * 360;
}
