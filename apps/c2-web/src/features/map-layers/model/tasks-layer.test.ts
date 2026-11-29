import type { IncidentTask } from '@sar/contracts';
import { describe, expect, test } from 'vitest';
import { tasksLayerOf, taskStateColorToken } from './tasks-layer';

function sampleTask(overrides: Partial<IncidentTask> = {}): IncidentTask {
  return {
    taskId: 'task-1',
    incidentId: 'inc-1',
    name: 'Sector North',
    type: 'area-scan',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [34.9, 31.0],
          [34.92, 31.0],
          [34.92, 31.02],
          [34.9, 31.02],
          [34.9, 31.0],
        ],
      ],
    },
    sweepWidthM: 25,
    state: 'created',
    extendsBeyondSearchArea: false,
    assignments: [],
    createdAt: '2026-11-28T08:00:00Z',
    createdBy: 'op-1',
    version: 1,
    ...overrides,
  };
}

describe('tasksLayerOf (S6-25, FR-401, FR-608)', () => {
  test('returns undefined when there are no polygon tasks', () => {
    expect(tasksLayerOf([], {}, {})).toBeUndefined();
    const withoutGeometry = sampleTask({ taskId: 'task-empty', geometry: undefined });
    expect(tasksLayerOf(['task-empty'], { 'task-empty': withoutGeometry }, {})).toBeUndefined();
  });

  test('builds polygon descriptors with state color tokens, centroids, and per-task coverage %', () => {
    const t1 = sampleTask({ taskId: 'task-1', name: 'Sector North', state: 'in-progress' });
    const t2 = sampleTask({ taskId: 'task-2', name: 'Sector South', state: 'reported' });
    const layer = tasksLayerOf(
      ['task-1', 'task-2'],
      { 'task-1': t1, 'task-2': t2 },
      {
        'task-1': {
          taskId: 'task-1',
          coveredPct: 45.2,
          lowAccuracySharePct: 4.5,
        },
      },
    );

    expect(layer).toBeDefined();
    expect(layer?.kind).toBe('tasks');
    expect(layer?.tasks).toHaveLength(2);
    expect(layer?.tasks[0]?.colorToken).toBe('--map-coverage');
    expect(layer?.tasks[0]?.coveredPct).toBe(45.2);
    expect(layer?.tasks[0]?.labelPosition[0]).toBeCloseTo(34.91, 6);
    expect(layer?.tasks[0]?.labelPosition[1]).toBeCloseTo(31.01, 6);
    expect(layer?.tasks[1]?.colorToken).toBe('--map-participant-simulated');
    expect(layer?.tasks[1]?.coveredPct).toBeUndefined();
  });

  test('maps known states to design tokens and unknown open-catalog states to fallback token', () => {
    expect(taskStateColorToken('created')).toBe('--map-search-area');
    expect(taskStateColorToken('assigned')).toBe('--map-participant-ok');
    expect(taskStateColorToken('accepted')).toBe('--map-participant-ok');
    expect(taskStateColorToken('in-progress')).toBe('--map-coverage');
    expect(taskStateColorToken('reported')).toBe('--map-participant-simulated');
    expect(taskStateColorToken('closed')).toBe('--map-track-outside-window');
    expect(taskStateColorToken('suspended')).toBe('--map-participant-no-comms');
    expect(taskStateColorToken('future-state')).toBe('--map-track-other');
  });
});
