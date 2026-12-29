import type { MapDataSnapshot, ReadableStore } from '../core';
import {
  COVERAGE_SOURCE,
  POSITION_SOURCE,
  SEARCH_AREA_SOURCE,
  TASK_AREA_SOURCE,
  TRACK_SOURCE,
  type GeoJsonData,
  coverageData,
  positionData,
  searchAreaData,
  taskAreaData,
  trackData,
} from './layers';

/** The one map capability the binding needs: replace the data of a named GeoJSON source. */
export interface MapDataTarget {
  setData(sourceId: string, data: GeoJsonData): void;
}

/**
 * Feeds the overlay sources from the core `mapData` store. Snapshots are immutable, so each
 * source is written only when its slice changed — and the track source only when `trackVersion`
 * changed, as the core contract requires (an unchanged version means an unchanged track).
 * Returns the unsubscribe function.
 */
export function bindMapData(
  store: ReadableStore<MapDataSnapshot>,
  target: MapDataTarget,
): () => void {
  let previous: MapDataSnapshot | null = null;
  let trackVersion: number | null = null;
  const apply = () => {
    const snapshot = store.getSnapshot();
    if (snapshot === previous) return;
    if (!previous || snapshot.searchArea !== previous.searchArea) {
      target.setData(SEARCH_AREA_SOURCE, searchAreaData(snapshot));
    }
    if (!previous || snapshot.taskArea !== previous.taskArea) {
      target.setData(TASK_AREA_SOURCE, taskAreaData(snapshot));
    }
    if (!previous || snapshot.ownCoverage !== previous.ownCoverage) {
      target.setData(COVERAGE_SOURCE, coverageData(snapshot));
    }
    if (snapshot.trackVersion !== trackVersion) {
      trackVersion = snapshot.trackVersion;
      target.setData(TRACK_SOURCE, trackData(snapshot));
    }
    if (!previous || snapshot.ownPosition !== previous.ownPosition) {
      target.setData(POSITION_SOURCE, positionData(snapshot));
    }
    previous = snapshot;
  };
  apply();
  return store.subscribe(apply);
}
