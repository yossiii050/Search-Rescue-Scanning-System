// @vitest-environment node
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, test, vi } from 'vitest';
import { IndexedDbStorage } from './indexeddb-storage';

describe('IndexedDbStorage', () => {
  test('requests persistent browser storage and commits related values together', async () => {
    const factory = new IDBFactory();
    const persist = vi.fn(async () => true);
    const first = new IndexedDbStorage('field-store-test', factory, { persist });
    await first.setMany([
      { key: 'device.sourceId', value: 'web-install-1' },
      { key: 'device.nextSeq', value: 9 },
    ]);

    const reloaded = new IndexedDbStorage('field-store-test', factory, { persist });
    expect(await reloaded.get('device.sourceId')).toBe('web-install-1');
    expect(await reloaded.get('device.nextSeq')).toBe(9);
    expect(await reloaded.keys('device.')).toEqual(['device.nextSeq', 'device.sourceId']);
    expect(await reloaded.entries('device.')).toEqual([
      { key: 'device.nextSeq', value: 9 },
      { key: 'device.sourceId', value: 'web-install-1' },
    ]);
    expect(await reloaded.persistenceRequested).toBe(true);
    expect(persist).toHaveBeenCalledTimes(2);

    await reloaded.deleteMany(['device.sourceId', 'device.nextSeq']);
    expect(await first.entries('device.')).toEqual([]);
  });
});
