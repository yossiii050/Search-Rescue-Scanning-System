import type { CancelTimer, Clock } from '../shared/lib/clock';

export interface ManualClock extends Clock {
  /** Move time forward, firing every timer that falls due, in time order (ties in creation order). */
  advance(ms: number): void;
  /** Number of timers that have not fired and were not cancelled. */
  pending(): number;
}

/** A clock that only moves when a test says so (conventions §9 rule 4). */
export function createManualClock(start = 0, random: () => number = () => 0.5): ManualClock {
  let current = start;
  let nextId = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();

  const nextDue = (limit: number) => {
    let best: [number, { at: number; callback: () => void }] | undefined;
    for (const entry of timers) {
      if (entry[1].at > limit) continue;
      if (!best || entry[1].at < best[1].at) best = entry;
    }
    return best;
  };

  return {
    now: () => current,
    random,
    setTimeout(callback, ms): CancelTimer {
      const id = nextId++;
      timers.set(id, { at: current + Math.max(0, ms), callback });
      return () => timers.delete(id);
    },
    advance(ms) {
      const target = current + ms;
      for (let due = nextDue(target); due; due = nextDue(target)) {
        timers.delete(due[0]);
        current = Math.max(current, due[1].at);
        due[1].callback();
      }
      current = target;
    },
    pending: () => timers.size,
  };
}
