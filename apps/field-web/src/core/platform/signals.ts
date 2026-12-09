/**
 * Browser signals the core follows: network state (`navigator.onLine`) and page visibility. Outside a browser
 * (Node tests) both report true and never change.
 */
export interface BooleanSignal {
  get(): boolean;
  /** Calls `listener` on every change; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

const constantTrue: BooleanSignal = { get: () => true, subscribe: () => () => undefined };

/** `navigator.onLine` and the `online` / `offline` events. */
export function browserOnlineSignal(): BooleanSignal {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return constantTrue;
  return {
    get: () => navigator.onLine,
    subscribe(listener) {
      window.addEventListener('online', listener);
      window.addEventListener('offline', listener);
      return () => {
        window.removeEventListener('online', listener);
        window.removeEventListener('offline', listener);
      };
    },
  };
}

/** `document.visibilityState` and `visibilitychange`. */
export function browserVisibilitySignal(): BooleanSignal {
  if (typeof document === 'undefined') return constantTrue;
  return {
    get: () => document.visibilityState !== 'hidden',
    subscribe(listener) {
      document.addEventListener('visibilitychange', listener);
      return () => document.removeEventListener('visibilitychange', listener);
    },
  };
}

/** A signal the caller sets (tests, the developer panel). */
export interface SettableSignal extends BooleanSignal {
  set(value: boolean): void;
}

export function createSettableSignal(initial = true): SettableSignal {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      if (next === value) return;
      value = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
