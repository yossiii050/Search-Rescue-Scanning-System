import { describe, expect, test } from 'vitest';
import type { GeoJsonPolygon } from '../../../shared/lib/polygon-geometry';
import {
  addDraftVertex,
  closeDraftPolygon,
  createPolygonDraft,
  moveDraftVertex,
  undoDraftVertex,
} from './polygon-draw';

describe('polygon-draw model (S6-20)', () => {
  test('starts empty and open for a new polygon, and closed with vertices when editing', () => {
    expect(createPolygonDraft()).toEqual({ vertices: [], closed: false });
    const existing: GeoJsonPolygon = {
      type: 'Polygon',
      coordinates: [
        [
          [34.95, 31.01],
          [34.96, 31.01],
          [34.96, 31.02],
          [34.95, 31.01],
        ],
      ],
    };
    expect(createPolygonDraft(existing)).toEqual({
      vertices: [
        [34.95, 31.01],
        [34.96, 31.01],
        [34.96, 31.02],
      ],
      closed: true,
    });
  });

  test('adds vertices until closed, then ignores map clicks while allowing vertex drag', () => {
    let draft = createPolygonDraft();
    draft = addDraftVertex(draft, [34.95, 31.01]);
    draft = addDraftVertex(draft, [34.96, 31.01]);
    expect(closeDraftPolygon(draft).closed).toBe(false);
    draft = addDraftVertex(draft, [34.96, 31.02]);
    draft = closeDraftPolygon(draft);
    expect(draft.closed).toBe(true);

    const afterIgnoredClick = addDraftVertex(draft, [34.97, 31.03]);
    expect(afterIgnoredClick).toBe(draft);

    const moved = moveDraftVertex(draft, 1, [34.965, 31.015]);
    expect(moved.vertices[1]).toEqual([34.965, 31.015]);
    expect(moved.closed).toBe(true);
  });

  test('undo removes the last vertex and reopens if fewer than 3 remain', () => {
    let draft = createPolygonDraft();
    draft = addDraftVertex(draft, [34.95, 31.01]);
    draft = addDraftVertex(draft, [34.96, 31.01]);
    draft = addDraftVertex(draft, [34.96, 31.02]);
    draft = closeDraftPolygon(draft);
    const undone = undoDraftVertex(draft);
    expect(undone.vertices).toHaveLength(2);
    expect(undone.closed).toBe(false);
  });
});
