/**
 * Device storage of the core (ADR-0026 rule 6). Sprint 8 S8-02 ships the in-memory adapter; S8-04 adds the
 * IndexedDB adapter behind the same interface. Values are structured-clonable data.
 */
export interface KeyValueStorage {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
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
    delete(key) {
      data.delete(key);
      return Promise.resolve();
    },
    keys: (prefix = '') => Promise.resolve([...data.keys()].filter((k) => k.startsWith(prefix))),
  };
}
