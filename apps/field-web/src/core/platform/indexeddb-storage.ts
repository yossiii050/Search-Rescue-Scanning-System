import { createMemoryStorage, type KeyValueStorage } from './storage';

interface StoredEntry {
  key: string;
  value: unknown;
}

interface PersistenceRequester {
  persist?: () => Promise<boolean>;
}

/** IndexedDB key/value adapter for durable field-device state (ADR-0026 rule 6). */
export class IndexedDbStorage implements KeyValueStorage {
  readonly persistenceRequested: Promise<boolean>;
  private readonly database: Promise<IDBDatabase>;

  constructor(
    name = 'sar-field-device',
    factory: IDBFactory = indexedDB,
    persistence: PersistenceRequester | undefined = typeof navigator === 'undefined'
      ? undefined
      : navigator.storage,
  ) {
    this.database = new Promise((resolve, reject) => {
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('entries'))
          db.createObjectStore('entries', { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
      request.onblocked = () => reject(new Error('IndexedDB upgrade is blocked'));
    });
    this.persistenceRequested = persistence?.persist
      ? persistence.persist().catch(() => false)
      : Promise.resolve(false);
  }

  async get<T>(key: string): Promise<T | undefined> {
    const db = await this.database;
    const transaction = db.transaction('entries', 'readonly');
    const request = transaction.objectStore('entries').get(key) as IDBRequest<
      StoredEntry | undefined
    >;
    const entry = await requestValue(request);
    await transactionDone(transaction);
    return entry?.value as T | undefined;
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.setMany([{ key, value }]);
  }

  async setMany(values: readonly { key: string; value: unknown }[]): Promise<void> {
    if (values.length === 0) return;
    const db = await this.database;
    const transaction = db.transaction('entries', 'readwrite');
    const store = transaction.objectStore('entries');
    for (const { key, value } of values) store.put({ key, value } satisfies StoredEntry);
    await transactionDone(transaction);
  }

  async delete(key: string): Promise<void> {
    await this.deleteMany([key]);
  }

  async deleteMany(keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    const db = await this.database;
    const transaction = db.transaction('entries', 'readwrite');
    const store = transaction.objectStore('entries');
    for (const key of keys) store.delete(key);
    await transactionDone(transaction);
  }

  async entries<T>(prefix = ''): Promise<{ key: string; value: T }[]> {
    const db = await this.database;
    const transaction = db.transaction('entries', 'readonly');
    const request = transaction.objectStore('entries').getAll() as IDBRequest<StoredEntry[]>;
    const entries = await requestValue(request);
    await transactionDone(transaction);
    return entries
      .filter((entry) => entry.key.startsWith(prefix))
      .map(({ key, value }) => ({ key, value: value as T }));
  }

  async keys(prefix = ''): Promise<string[]> {
    return (await this.entries(prefix)).map((entry) => entry.key);
  }
}

export function createPlatformStorage(): KeyValueStorage {
  return typeof indexedDB === 'undefined' ? createMemoryStorage() : new IndexedDbStorage();
}

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction failed'));
  });
}
