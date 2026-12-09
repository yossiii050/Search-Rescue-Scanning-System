/**
 * Device storage of the core (ADR-0026 rule 6). Sprint 8 S8-02 ships the in-memory adapter; S8-04 adds the
 * IndexedDB adapter behind the same interface. Values are structured-clonable data.
 */
export interface KeyValueStorage {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  /** Stores related values in one durable transaction. */
  setMany(values: readonly { key: string; value: unknown }[]): Promise<void>;
  delete(key: string): Promise<void>;
  deleteMany(keys: readonly string[]): Promise<void>;
  entries<T>(prefix?: string): Promise<{ key: string; value: T }[]>;
  keys(prefix?: string): Promise<string[]>;
}

export function createMemoryStorage(): KeyValueStorage {
  const data = new Map<string, unknown>();
  return {
    get: <T>(key: string) => Promise.resolve(data.get(key) as T | undefined),
    set(key, value) {
      data.set(key, structuredClone(value));
      return Promise.resolve();
    },
    setMany(values) {
      for (const { key, value } of values) data.set(key, structuredClone(value));
      return Promise.resolve();
    },
    delete(key) {
      data.delete(key);
      return Promise.resolve();
    },
    deleteMany(keys) {
      for (const key of keys) data.delete(key);
      return Promise.resolve();
    },
    entries: async <T>(prefix = '') =>
      [...data.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => ({ key, value: structuredClone(value) as T })),
    keys: (prefix = '') => Promise.resolve([...data.keys()].filter((k) => k.startsWith(prefix))),
  };
}
