/**
 * The subscription interface of every core store (`getSnapshot`, `subscribe`), shaped for React's
 * `useSyncExternalStore` (core/react.ts) and usable from plain TypeScript. Snapshots are immutable: a change
 * replaces the snapshot, so `getSnapshot()` returns the same object until something changed.
 */
export interface ReadableStore<T> {
  getSnapshot(): T;
  /** Calls `listener` after every change; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

/** The writable side, internal to the core. */
export interface WritableStore<T> extends ReadableStore<T> {
  set(next: T): void;
  update(change: (previous: T) => T): void;
}

export function createStore<T>(initial: T): WritableStore<T> {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  const set = (next: T) => {
    if (Object.is(next, snapshot)) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set,
    update: (change) => set(change(snapshot)),
  };
}

/** The read-only view of a writable store that the public API hands out. */
export function readOnly<T>(store: WritableStore<T>): ReadableStore<T> {
  return { getSnapshot: store.getSnapshot, subscribe: store.subscribe };
}
