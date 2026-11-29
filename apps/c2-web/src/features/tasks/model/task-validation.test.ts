import { ApiError } from '@sar/api-client';
import type { IncidentTask } from '@sar/contracts';
import { resources } from '@sar/i18n';
import i18next from 'i18next';
import { describe, expect, test } from 'vitest';
import {
  DEFAULT_SWEEP_WIDTH_LIMITS,
  formatTaskCommandError,
  isTaskEditable,
  isValidTaskName,
  parseOptionalSweepWidth,
  polygonFromTaskGeometry,
  polygonVertexCount,
} from './task-validation';

function translator(lng: string) {
  const instance = i18next.createInstance();
  void instance.init({
    resources,
    lng,
    ns: ['common', 'codes', 'incidents', 'tasks'],
    defaultNS: 'common',
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return instance.t;
}

function sampleTask(state: string): IncidentTask {
  return {
    taskId: 'task-1',
    incidentId: 'inc-1',
    name: 'Sector North',
    type: 'area-scan',
    sweepWidthM: 25,
    state,
    extendsBeyondSearchArea: false,
    assignments: [],
    createdAt: '2026-11-28T08:00:00Z',
    createdBy: 'op-1',
    version: 1,
  };
}

describe('task-validation (S6-25, FR-401, FR-410)', () => {
  test('validates task names between 1 and 100 trimmed characters', () => {
    expect(isValidTaskName('')).toBe(false);
    expect(isValidTaskName('   ')).toBe(false);
    expect(isValidTaskName('Sector North')).toBe(true);
    expect(isValidTaskName('a'.repeat(100))).toBe(true);
    expect(isValidTaskName('a'.repeat(101))).toBe(false);
  });

  test('parses optional sweep width against catalog range', () => {
    expect(parseOptionalSweepWidth('', DEFAULT_SWEEP_WIDTH_LIMITS)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(parseOptionalSweepWidth('25', DEFAULT_SWEEP_WIDTH_LIMITS)).toEqual({
      ok: true,
      value: 25,
    });
    expect(parseOptionalSweepWidth('1.5', DEFAULT_SWEEP_WIDTH_LIMITS)).toEqual({ ok: false });
    expect(parseOptionalSweepWidth('250', DEFAULT_SWEEP_WIDTH_LIMITS)).toEqual({ ok: false });
    expect(parseOptionalSweepWidth('abc', DEFAULT_SWEEP_WIDTH_LIMITS)).toEqual({ ok: false });
  });

  test('marks closed and suspended tasks as non-editable', () => {
    expect(isTaskEditable(sampleTask('created'))).toBe(true);
    expect(isTaskEditable(sampleTask('assigned'))).toBe(true);
    expect(isTaskEditable(sampleTask('in-progress'))).toBe(true);
    expect(isTaskEditable(sampleTask('reported'))).toBe(true);
    expect(isTaskEditable(sampleTask('closed'))).toBe(false);
    expect(isTaskEditable(sampleTask('suspended'))).toBe(false);
  });

  test('extracts GeoJsonPolygon and counts distinct vertices', () => {
    const polygon = polygonFromTaskGeometry({
      type: 'Polygon',
      coordinates: [
        [
          [34.9, 31.0],
          [34.92, 31.0],
          [34.92, 31.02],
          [34.9, 31.0],
        ],
      ],
    });
    expect(polygon).toBeDefined();
    expect(polygonVertexCount(polygon!)).toBe(3);
    expect(polygonFromTaskGeometry(undefined)).toBeUndefined();
  });

  test('formats server geometry-invalid errors with translated detail code', () => {
    const t = translator('en');
    const err = new ApiError(422, {
      type: 'about:blank',
      status: 422,
      reasonCode: 'task.geometry-invalid',
      data: { detail: 'self-intersection' },
    });
    const formatted = formatTaskCommandError(err, t, 'en');
    expect(formatted.isConflict).toBe(false);
    expect(formatted.message).toBe('The task area polygon is invalid: The area crosses itself');
  });

  test('flags 409 optimistic concurrency conflicts', () => {
    const t = translator('en');
    const err = new ApiError(409, {
      type: 'about:blank',
      status: 409,
      reasonCode: 'concurrency.version-conflict',
      data: {
        currentVersion: 4,
        changedBy: 'Operator B',
        changedAt: '2026-11-28T09:15:00Z',
      },
    });
    const formatted = formatTaskCommandError(err, t, 'en');
    expect(formatted.isConflict).toBe(true);
    expect(formatted.message).toContain('Operator B');
  });
});
