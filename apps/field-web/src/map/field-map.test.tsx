import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLoopbackCore, demoFixture } from '../core';
import { renderWithProviders } from '../test/render-app';

// jsdom has no WebGL: the engine is replaced by a stub that records what the component does.
const engine = vi.hoisted(() => {
  class FakeMap {
    static instances: FakeMap[] = [];
    options: Record<string, unknown>;
    handlers = new Map<string, () => void>();
    sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
    layers: string[] = [];
    easeTo = vi.fn();
    isMoving = () => false;
    remove = vi.fn();
    constructor(options: Record<string, unknown>) {
      this.options = options;
      FakeMap.instances.push(this);
    }
    on(event: string, handler: () => void) {
      this.handlers.set(event, handler);
      if (event === 'load') handler();
      return this;
    }
    addSource(id: string) {
      this.sources.set(id, { setData: vi.fn() });
    }
    addLayer(layer: { id: string }) {
      this.layers.push(layer.id);
    }
    getSource(id: string) {
      return this.sources.get(id);
    }
  }
  return { FakeMap };
});
vi.mock('maplibre-gl', () => ({ default: { Map: engine.FakeMap } }));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('./engine-setup', () => ({ prepareMapEngine: vi.fn() }));

import { FieldMap, polygonCenter } from './field-map';

beforeEach(() => {
  engine.FakeMap.instances.length = 0;
});
afterEach(() => {
  vi.clearAllMocks();
});

function renderMap() {
  const core = createLoopbackCore({ fixture: demoFixture(), track: null });
  renderWithProviders(<FieldMap />, { core });
}

function engineMap() {
  return engine.FakeMap.instances[0]!;
}

describe('polygonCenter', () => {
  it('averages the outer ring', () => {
    const [lon, lat] = polygonCenter({
      type: 'Polygon',
      coordinates: [
        [
          [35.0, 31.0],
          [35.02, 31.0],
          [35.02, 31.02],
          [35.0, 31.02],
        ],
      ],
    });
    expect(lon).toBeCloseTo(35.01, 6);
    expect(lat).toBeCloseTo(31.01, 6);
  });
});

describe('FieldMap', () => {
  it('creates the map with the overlay sources and layers and a named region (S8-22 AC 1)', () => {
    renderMap();
    const map = engineMap();
    expect(screen.getByRole('region', { name: 'מפת החיפוש' })).toBeTruthy();
    expect([...map.sources.keys()]).toEqual([
      'search-area',
      'task-area',
      'own-coverage',
      'own-track',
      'own-position',
    ]);
    expect(map.layers).toContain('track-core');
    expect(map.layers).toContain('position-dot');
    // The licence attribution is always on.
    expect(JSON.stringify(map.options.attributionControl)).toContain('OpenMapTiles');
  });

  it('offers the tilt toggle and an always-present re-center button that shows whether the map follows', () => {
    renderMap();
    const map = engineMap();
    expect(screen.getByRole('button', { name: 'הטיית המפה' })).toBeTruthy();
    const recenter = screen.getByRole('button', { name: 'חזרה למיקום שלי' });
    expect(recenter.getAttribute('aria-pressed')).toBe('true');
    act(() => map.handlers.get('dragstart')?.());
    expect(
      screen.getByRole('button', { name: 'חזרה למיקום שלי' }).getAttribute('aria-pressed'),
    ).toBe('false');
  });
});
