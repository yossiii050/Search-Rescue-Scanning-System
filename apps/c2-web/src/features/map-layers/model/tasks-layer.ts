import type { IncidentTask } from '@sar/contracts';
import type { TaskCoverageStat } from '../../incident-state';
import type { PolygonRings, TaskAreaDescriptor, TasksLayerDescriptor } from './layer-descriptors';

/** Maps an open-catalog task state code to an existing design token in `tokens.css`. */
export function taskStateColorToken(state: string): string {
  switch (state) {
    case 'created':
      return '--map-search-area';
    case 'assigned':
    case 'accepted':
      return '--map-participant-ok';
    case 'in-progress':
      return '--map-coverage';
    case 'reported':
      return '--map-participant-simulated';
    case 'closed':
      return '--map-track-outside-window';
    case 'suspended':
      return '--map-participant-no-comms';
    default:
      return '--map-track-other';
  }
}

function isPosition(value: unknown): value is readonly [number, number] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  );
}

function polygonRingsOf(geometry: IncidentTask['geometry']): PolygonRings | undefined {
  if (!geometry || geometry.type !== 'Polygon' || !Array.isArray(geometry.coordinates)) {
    return undefined;
  }
  const rings: (readonly [number, number])[][] = [];
  for (const rawRing of geometry.coordinates) {
    if (!Array.isArray(rawRing)) return undefined;
    const ring: (readonly [number, number])[] = [];
    for (const point of rawRing) {
      if (!isPosition(point)) return undefined;
      ring.push([point[0], point[1]]);
    }
    if (ring.length < 4) return undefined;
    rings.push(ring);
  }
  return rings.length > 0 ? rings : undefined;
}

function ringCentroid(ring: readonly (readonly [number, number])[]): readonly [number, number] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  const count =
    first && last && first[0] === last[0] && first[1] === last[1] ? ring.length - 1 : ring.length;
  let sumLon = 0;
  let sumLat = 0;
  for (let i = 0; i < count; i += 1) {
    const pt = ring[i]!;
    sumLon += pt[0];
    sumLat += pt[1];
  }
  return [sumLon / count, sumLat / count];
}

/**
 * Builds the engine-neutral tasks map layer descriptor (S6-25, FR-401, FR-608).
 * Returns `undefined` when there are no polygon tasks to render.
 */
export function tasksLayerOf(
  taskIds: readonly string[],
  tasks: Readonly<Record<string, IncidentTask>>,
  taskCoverageById: Readonly<Record<string, TaskCoverageStat>>,
): TasksLayerDescriptor | undefined {
  const areas: TaskAreaDescriptor[] = [];
  for (const id of taskIds) {
    const task = tasks[id];
    if (!task) continue;
    const rings = polygonRingsOf(task.geometry);
    if (!rings) continue;
    const exterior = rings[0]!;
    areas.push({
      taskId: task.taskId,
      name: task.name,
      state: task.state,
      rings,
      colorToken: taskStateColorToken(task.state),
      labelPosition: ringCentroid(exterior),
      coveredPct: taskCoverageById[task.taskId]?.coveredPct,
    });
  }
  if (areas.length === 0) return undefined;
  return {
    kind: 'tasks',
    id: 'tasks',
    tasks: areas,
  };
}
