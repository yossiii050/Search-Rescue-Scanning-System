import type { ValueSignal, WakeLockState } from './device';

/**
 * The screen wake lock (Screen Wake Lock API): `request()` keeps the screen on, `release()` lets it sleep. The
 * system releases it when the page is hidden; the state then goes back to `inactive` and the location provider
 * requests it again when the page is visible (findings: the lock must be reacquired on return).
 */
export interface ScreenWakeLock extends ValueSignal<WakeLockState> {
  request(): Promise<void>;
  release(): Promise<void>;
}

interface WakeLockSentinelLike {
  readonly released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}

/** The part of `navigator.wakeLock` the adapter uses. */
export interface WakeLockApi {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

function createSignal<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      if (Object.is(next, value)) return;
      value = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** A wake lock over the given API; `unsupported` (requests do nothing) when the API is missing. */
export function createWakeLock(api: WakeLockApi | undefined): ScreenWakeLock {
  const state = createSignal<WakeLockState>(api ? 'inactive' : 'unsupported');
  let sentinel: WakeLockSentinelLike | null = null;
  let wanted = false;
  let pending: Promise<void> | null = null;
  return {
    get: state.get,
    subscribe: state.subscribe,
    request() {
      wanted = true;
      if (!api || (sentinel && !sentinel.released) || pending) return pending ?? Promise.resolve();
      pending = api
        .request('screen')
        .then(async (lock) => {
          if (!wanted) {
            await lock.release();
            return;
          }
          sentinel = lock;
          state.set('active');
          lock.addEventListener('release', () => {
            if (sentinel === lock) sentinel = null;
            state.set('inactive');
          });
        })
        .catch(() => {
          // Refused (page hidden, Low Power Mode, no gesture yet): stays inactive; the next request tries again.
          state.set('inactive');
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    },
    async release() {
      wanted = false;
      const lock = sentinel;
      sentinel = null;
      if (lock && !lock.released) await lock.release().catch(() => undefined);
      if (api) state.set('inactive');
    },
  };
}

/** A wake lock for tests: `systemRelease()` does what the system does when the page is hidden. */
export interface MemoryWakeLock extends ScreenWakeLock {
  systemRelease(): void;
  readonly requests: number;
}

export function createMemoryWakeLock(supported = true): MemoryWakeLock {
  const state = createSignal<WakeLockState>(supported ? 'inactive' : 'unsupported');
  let requests = 0;
  return {
    get: state.get,
    subscribe: state.subscribe,
    get requests() {
      return requests;
    },
    request() {
      requests += 1;
      if (supported) state.set('active');
      return Promise.resolve();
    },
    release() {
      if (supported) state.set('inactive');
      return Promise.resolve();
    },
    systemRelease() {
      if (supported) state.set('inactive');
    },
  };
}
