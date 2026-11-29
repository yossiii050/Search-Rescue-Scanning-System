import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, test, vi } from 'vitest';
import type { GeoJsonPolygon } from '../../../shared/lib/polygon-geometry';
import { renderWithLocale } from '../../../test/render-with-locale';
import { buildPolygonDraftLayers } from '../model/deck-layers';
import { MapCanvas } from './map-canvas';

const engine = vi.hoisted(() => ({
  mapProps: {} as Record<string, unknown>,
  markers: [] as Record<string, unknown>[],
}));

vi.mock('react-map-gl/maplibre', () => ({
  Map: (props: Record<string, unknown> & { children?: ReactNode }) => {
    engine.mapProps = props;
    engine.markers = [];
    return <div data-map>{props.children}</div>;
  },
  Marker: (props: Record<string, unknown> & { children?: ReactNode }) => {
    engine.markers.push(props);
    return <div data-marker>{props.children}</div>;
  },
  NavigationControl: () => null,
  AttributionControl: () => null,
  useControl: () => ({ setProps: vi.fn() }),
  useMap: () => ({ current: undefined }),
}));
vi.mock('@deck.gl/mapbox', () => ({ MapboxOverlay: class {} }));
vi.mock('maplibre-gl', () => ({
  getRTLTextPluginStatus: () => 'unavailable',
  setRTLTextPlugin: vi.fn(() => Promise.resolve()),
}));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));

const sources = {
  vectorTileJsonUrl: 'https://tiles.test/vector',
  terrainTileJsonUrl: 'https://tiles.test/terrain.json',
  glyphsUrl: 'https://tiles.test/fonts/{fontstack}/{range}.pbf',
};
const initialView = { center: [34.95, 31.01] as const, zoom: 12, bearing: 0, pitch: 0 };

function seedTokens() {
  const root = document.documentElement.style;
  for (const token of [
    'land',
    'landcover',
    'urban',
    'water',
    'waterway',
    'road-path',
    'road-minor',
    'road-major',
    'road-motorway',
    'label',
    'label-halo',
    'hillshade-shadow',
    'hillshade-highlight',
    'hillshade-accent',
    'building',
    'building-top',
  ]) {
    root.setProperty(`--map-${token}`, 'rgb(1, 2, 3)');
  }
  root.setProperty('--color-accent', 'rgb(76, 194, 255)');
  root.setProperty('--color-danger-bg', 'rgb(185, 28, 28)');
}

function clickMap(lon: number, lat: number) {
  const onClick = engine.mapProps.onClick as (e: { lngLat: { lng: number; lat: number } }) => void;
  act(() => {
    onClick({ lngLat: { lng: lon, lat } });
  });
}

describe('MapCanvas polygon drawing and editing tool (S6-20, FR-707 AC 1)', () => {
  test('AC 1: drawing a polygon and confirming returns a valid closed GeoJSON Polygon [lon, lat]', async () => {
    seedTokens();
    const user = userEvent.setup();
    const onComplete = vi.fn();
    const onCancel = vi.fn();
    const onMapClick = vi.fn();

    renderWithLocale(
      <MapCanvas
        sources={sources}
        initialView={initialView}
        onMapClick={onMapClick}
        polygonDraw={{ onComplete, onCancel }}
      />,
      { lang: 'en' },
    );

    const confirmButton = screen.getByRole('button', { name: 'Confirm area' });
    expect(confirmButton).toBeDisabled();

    clickMap(34.95, 31.01);
    clickMap(34.96, 31.01);
    expect(onMapClick).not.toHaveBeenCalled();
    expect(confirmButton).toBeDisabled();

    clickMap(34.96, 31.02);
    expect(engine.markers).toHaveLength(3);
    expect(confirmButton).toBeEnabled();

    // Closing via the first vertex stops further map clicks from appending vertices.
    await user.click(screen.getByRole('button', { name: 'Close polygon at vertex 1' }));
    clickMap(34.99, 31.05);
    expect(engine.markers).toHaveLength(3);

    await user.click(confirmButton);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({
      type: 'Polygon',
      coordinates: [
        [
          [34.95, 31.01],
          [34.96, 31.01],
          [34.96, 31.02],
          [34.95, 31.01],
        ],
      ],
    });
  });

  test('AC 2: self-intersecting draft shows an inline error, blocks confirmation, and recovers when dragged valid', async () => {
    seedTokens();
    const user = userEvent.setup();
    const onComplete = vi.fn();

    renderWithLocale(
      <MapCanvas
        sources={sources}
        initialView={initialView}
        polygonDraw={{ onComplete, onCancel: vi.fn() }}
      />,
      { lang: 'en' },
    );

    // Bowtie self-intersecting order.
    clickMap(34.95, 31.01);
    clickMap(34.96, 31.02);
    clickMap(34.96, 31.01);
    clickMap(34.95, 31.02);

    expect(screen.getByRole('alert')).toHaveTextContent('Polygon edges cannot intersect.');
    const confirmButton = screen.getByRole('button', { name: 'Confirm area' });
    expect(confirmButton).toBeDisabled();

    // Drag vertex 2 so the polygon becomes a valid non-intersecting quad.
    const vertex2 = engine.markers[1] as {
      onDragEnd: (e: { lngLat: { lng: number; lat: number } }) => void;
    };
    const vertex3 = engine.markers[2] as {
      onDragEnd: (e: { lngLat: { lng: number; lat: number } }) => void;
    };
    act(() => {
      vertex2.onDragEnd({ lngLat: { lng: 34.96, lat: 31.01 } });
      vertex3.onDragEnd({ lngLat: { lng: 34.96, lat: 31.02 } });
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(confirmButton).toBeEnabled();
    await user.click(confirmButton);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  test('AC 2: zero-area collinear draft shows an inline error and cannot be confirmed', () => {
    seedTokens();
    renderWithLocale(
      <MapCanvas
        sources={sources}
        initialView={initialView}
        polygonDraw={{ onComplete: vi.fn(), onCancel: vi.fn() }}
      />,
      { lang: 'en' },
    );

    clickMap(34.95, 31.01);
    clickMap(34.96, 31.01);
    clickMap(34.97, 31.01);

    expect(screen.getByRole('alert')).toHaveTextContent('Polygon must have a non-zero area.');
    expect(screen.getByRole('button', { name: 'Confirm area' })).toBeDisabled();
  });

  test('AC 3: editing an existing polygon loads vertices, supports drag edits, and returns modified GeoJSON', async () => {
    seedTokens();
    const user = userEvent.setup();
    const onComplete = vi.fn();
    const existing: GeoJsonPolygon = {
      type: 'Polygon',
      coordinates: [
        [
          [34.95, 31.01],
          [34.96, 31.01],
          [34.96, 31.02],
          [34.95, 31.02],
          [34.95, 31.01],
        ],
      ],
    };

    renderWithLocale(
      <MapCanvas
        sources={sources}
        initialView={initialView}
        polygonDraw={{ initialPolygon: existing, onComplete, onCancel: vi.fn() }}
      />,
      { lang: 'en' },
    );

    expect(engine.markers).toHaveLength(4);
    const secondVertex = engine.markers[1] as {
      onDrag: (e: { lngLat: { lng: number; lat: number } }) => void;
      onDragEnd: (e: { lngLat: { lng: number; lat: number } }) => void;
    };
    act(() => {
      secondVertex.onDrag({ lngLat: { lng: 34.965, lat: 31.01 } });
      secondVertex.onDragEnd({ lngLat: { lng: 34.97, lat: 31.01 } });
    });

    await user.click(screen.getByRole('button', { name: 'Confirm area' }));
    expect(onComplete).toHaveBeenCalledWith({
      type: 'Polygon',
      coordinates: [
        [
          [34.95, 31.01],
          [34.97, 31.01],
          [34.96, 31.02],
          [34.95, 31.02],
          [34.95, 31.01],
        ],
      ],
    });
  });

  test('cancel button, undo button, and keyboard Escape work in both English and Hebrew (RTL)', async () => {
    seedTokens();
    const user = userEvent.setup();
    const onCancel = vi.fn();

    const { unmount } = renderWithLocale(
      <MapCanvas
        sources={sources}
        initialView={initialView}
        polygonDraw={{ onComplete: vi.fn(), onCancel }}
      />,
      { lang: 'he' },
    );

    expect(screen.getByRole('toolbar', { name: 'פקדי ציור מצולע' })).toBeInTheDocument();
    clickMap(34.95, 31.01);
    expect(engine.markers).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'ביטול קודקוד' }));
    expect(engine.markers).toHaveLength(0);

    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'ביטול' }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    unmount();
  });

  test('buildPolygonDraftLayers returns empty for <2 vertices and distinguishes valid vs invalid tokens', () => {
    const color = vi.fn((token: string): [number, number, number, number] =>
      token === '--color-danger-bg' ? [185, 28, 28, 255] : [76, 194, 255, 255],
    );
    const elevation = () => 10;

    expect(
      buildPolygonDraftLayers(
        { vertices: [[34.95, 31.01]], closed: false, valid: false },
        { color, elevation },
      ),
    ).toEqual([]);

    const validLayers = buildPolygonDraftLayers(
      {
        vertices: [
          [34.95, 31.01],
          [34.96, 31.01],
          [34.96, 31.02],
        ],
        closed: true,
        valid: true,
      },
      { color, elevation },
    );
    expect(validLayers.map((l) => l.id)).toEqual(['polygon-draft-fill', 'polygon-draft-outline']);
    expect(color).toHaveBeenCalledWith('--color-accent');

    color.mockClear();
    const invalidLayers = buildPolygonDraftLayers(
      {
        vertices: [
          [34.95, 31.01],
          [34.96, 31.01],
          [34.97, 31.01],
        ],
        closed: true,
        valid: false,
      },
      { color, elevation },
    );
    expect(invalidLayers).toHaveLength(2);
    expect(color).toHaveBeenCalledWith('--color-danger-bg');
  });
});
