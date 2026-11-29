import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { renderWithLocale } from '../../../test/render-with-locale';
import { MapCanvas } from './map-canvas';

// jsdom has no WebGL: the engine components are replaced by stubs that record what they are given.
const engine = vi.hoisted(() => ({
  mapProps: {} as Record<string, unknown>,
  navigation: {} as Record<string, unknown>,
  attribution: {} as Record<string, unknown>,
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
  NavigationControl: (props: Record<string, unknown>) => {
    engine.navigation = props;
    return null;
  },
  AttributionControl: (props: Record<string, unknown>) => {
    engine.attribution = props;
    return null;
  },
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
const initialView = { center: [34.95, 31.01] as const, zoom: 12, bearing: 10, pitch: 60 };

function renderMap(lang = 'en', onViewChange = vi.fn()) {
  // The token helper reads CSS variables, which jsdom does not load: define the ones the style uses.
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
  ])
    root.setProperty(`--map-${token}`, 'rgb(1, 2, 3)');
  return renderWithLocale(
    <MapCanvas sources={sources} initialView={initialView} onViewChange={onViewChange} />,
    { lang },
  );
}

describe('MapCanvas: all interactions with mouse and keyboard (FR-701 AC 2)', () => {
  test('every interaction handler is enabled, including the keyboard', () => {
    renderMap();
    expect(engine.mapProps).toMatchObject({
      keyboard: true,
      dragPan: true,
      dragRotate: true,
      scrollZoom: true,
      doubleClickZoom: true,
      touchZoomRotate: true,
      touchPitch: true,
    });
  });

  test('the map can be tilted far enough to see relief', () => {
    renderMap();
    expect(engine.mapProps.maxPitch).toBe(80);
  });

  test('zoom, rotation, and tilt can be done with visible controls', () => {
    renderMap();
    // The stock engine controls are replaced by the dark glass group (S6U-05, design §3.6).
    expect(Object.keys(engine.navigation)).toHaveLength(0);
    expect(screen.getByRole('toolbar', { name: 'Map controls' })).toBeInTheDocument();
    expect(within(screen.getByRole('toolbar')).getAllByRole('button')).toHaveLength(5);
  });

  test('the first camera is the one given, and the engine is told nothing else', () => {
    renderMap();
    expect(engine.mapProps.initialViewState).toEqual({
      longitude: 34.95,
      latitude: 31.01,
      zoom: 12,
      bearing: 10,
      pitch: 60,
    });
  });

  test('a camera movement is reported in engine-neutral terms', () => {
    const onViewChange = vi.fn();
    renderMap('en', onViewChange);
    const onMoveEnd = engine.mapProps.onMoveEnd as (e: unknown) => void;
    act(() =>
      onMoveEnd({ viewState: { longitude: 35, latitude: 31.5, zoom: 9, bearing: -20, pitch: 45 } }),
    );
    expect(onViewChange).toHaveBeenCalledWith({
      center: [35, 31.5],
      zoom: 9,
      bearing: -20,
      pitch: 45,
    });
  });
});

describe.each([
  { lang: 'en', title: 'Map', zoomIn: 'Zoom in', summary: 'Map data notices' },
  { lang: 'he', title: 'מפה', zoomIn: 'התקרבות', summary: 'הודעות על נתוני המפה' },
])('MapCanvas in $lang', ({ lang, title, zoomIn, summary }) => {
  test('the keyboard help is in the page and is attached to the focusable canvas of the engine', () => {
    renderMap(lang);
    const help = screen.getByText(/Shift/);
    const canvas = document.createElement('canvas');
    const onLoad = engine.mapProps.onLoad as (e: {
      target: { getCanvas: () => HTMLElement };
    }) => void;
    onLoad({ target: { getCanvas: () => canvas } });
    expect(canvas.getAttribute('aria-describedby')).toBe(help.id);
  });

  test('the controls are on the inline-end side, opposite the notices, in both directions', () => {
    renderMap(lang);
    const side = lang === 'he' ? 'left' : 'right';
    expect(engine.attribution.position).toBe(`bottom-${side}`);
  });

  test('there is no second landmark named like the engine canvas, which is the named map region', () => {
    renderMap(lang);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  test('control labels reach the engine in the language of the UI', () => {
    renderMap(lang);
    expect(engine.mapProps.locale).toMatchObject({
      'Map.Title': title,
      'NavigationControl.ZoomIn': zoomIn,
    });
  });

  test('place labels use the language of the UI', () => {
    renderMap(lang);
    const style = engine.mapProps.mapStyle as {
      layers: { id: string; layout?: Record<string, unknown> }[];
    };
    const city = style.layers.find((l) => l.id === 'label-place-city');
    expect(JSON.stringify(city?.layout?.['text-field'])).toContain(`name:${lang}`);
  });

  test('the notices are a keyboard-operable disclosure', async () => {
    const user = userEvent.setup();
    renderMap(lang);
    const disclosure = screen.getByRole('group');
    expect(disclosure).not.toHaveAttribute('open');
    await user.click(screen.getByText(summary));
    expect(disclosure).toHaveAttribute('open');
    expect(
      within(disclosure as HTMLElement).getByText(/Copernicus WorldDEM-30/, {
        selector: 'p:last-of-type',
      }),
    ).toBeInTheDocument();
  });
});

describe('MapCanvas: credits and legal notices (OQ-012)', () => {
  test('the Copernicus credit is in the map attribution and the verbatim article 6 notice is in the disclosure', async () => {
    const user = userEvent.setup();
    renderMap('en');
    expect(engine.attribution.customAttribution).toContain('Copernicus WorldDEM-30');
    expect(engine.attribution).toMatchObject({ compact: true });

    await user.click(screen.getByText('Map data notices'));
    expect(
      screen.getByText(
        /produced using Copernicus WorldDEM-30 © DLR e\.V\. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.',
      ),
    ).toBeInTheDocument();
  });
});

describe('MapCanvas: failure', () => {
  test('a map that cannot start (no WebGL) is replaced by a notice; other engine errors are not fatal', () => {
    renderMap('en');
    const onError = engine.mapProps.onError as (e: { error: Error }) => void;
    act(() => onError({ error: new Error('Failed to fetch a tile') }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    act(() => onError({ error: new Error('Failed to initialize WebGL') }));
    expect(screen.getByRole('alert')).toHaveTextContent('cannot be displayed');
  });
});

describe('MapCanvas: drag editing emits one command on release (S5-15 AC 2)', () => {
  test('dragging a reference point across multiple frames calls onReferencePointMove once on drag end', () => {
    const onMove = vi.fn();
    const onResize = vi.fn();
    renderWithLocale(
      <MapCanvas
        sources={sources}
        initialView={initialView}
        layers={[
          {
            kind: 'reference-points',
            id: 'reference-points',
            points: [
              {
                id: 'rp-1',
                position: [34.95, 31.01],
                shape: 'diamond',
                colorToken: '--map-reference-point',
                type: 'ipp',
                isPrimary: true,
              },
            ],
          },
          {
            kind: 'search-area',
            id: 'search-area',
            rings: [],
            colorToken: '--map-search-area',
            center: [34.95, 31.01],
            radiusM: 500,
          },
        ]}
        canMoveReferencePoints
        canEditSearchArea
        onReferencePointMove={onMove}
        onSearchAreaRadiusChange={onResize}
      />,
      { lang: 'en' },
    );

    expect(engine.markers).toHaveLength(2);
    const refMarker = engine.markers[0] as {
      onDrag: (e: { lngLat: { lng: number; lat: number } }) => void;
      onDragEnd: (e: { lngLat: { lng: number; lat: number } }) => void;
    };
    act(() => {
      refMarker.onDrag({ lngLat: { lng: 34.96, lat: 31.02 } });
      refMarker.onDrag({ lngLat: { lng: 34.97, lat: 31.03 } });
      refMarker.onDrag({ lngLat: { lng: 34.98, lat: 31.04 } });
    });
    expect(onMove).not.toHaveBeenCalled();

    act(() => {
      refMarker.onDragEnd({ lngLat: { lng: 34.98, lat: 31.04 } });
    });
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith('rp-1', { lat: 31.04, lon: 34.98 });

    const radiusMarker = engine.markers[1] as {
      onDrag: (e: { lngLat: { lng: number; lat: number } }) => void;
      onDragEnd: (e: { lngLat: { lng: number; lat: number } }) => void;
    };
    act(() => {
      radiusMarker.onDrag({ lngLat: { lng: 34.96, lat: 31.01 } });
      radiusMarker.onDrag({ lngLat: { lng: 34.97, lat: 31.01 } });
    });
    expect(onResize).not.toHaveBeenCalled();

    act(() => {
      radiusMarker.onDragEnd({ lngLat: { lng: 34.97, lat: 31.01 } });
    });
    expect(onResize).toHaveBeenCalledTimes(1);
    expect(onResize.mock.calls[0]?.[0]).toBeGreaterThan(1000);
  });
});
