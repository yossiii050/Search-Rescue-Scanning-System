import type { CollectionSnapshot } from './types';

/**
 * Live scanning time of a collection snapshot at `now` (pass `core.now()`, so the developer clock applies):
 * `scanningMs` plus the running interval since `scanningSince`.
 */
export function liveScanningMs(
  collection: Pick<CollectionSnapshot, 'scanningMs' | 'scanningSince'>,
  now: number,
): number {
  if (collection.scanningSince === null) return collection.scanningMs;
  return collection.scanningMs + Math.max(0, now - Date.parse(collection.scanningSince));
}
