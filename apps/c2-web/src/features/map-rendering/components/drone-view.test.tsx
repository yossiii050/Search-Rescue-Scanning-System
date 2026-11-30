import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { renderWithLocale } from '../../../test/render-with-locale';
import { DroneView } from './drone-view';

const engine = vi.hoisted(() => ({
  props: {} as Record<string, unknown>,
  setBearing: vi.fn(),
}));
vi.mock('react-map-gl/maplibre', async () => {
  const React = await import('react');
  // Like react-map-gl: a control outside a Map throws (the real library reads the map context).
  const MapContext = React.createContext(false);
  return {
    Map: (props: Record<string, unknown> & { children?: ReactNode }) => {
      engine.props = props;
      return (
        <MapContext.Provider value>
          <div data-map>{props.children}</div>
        </MapContext.Provider>
      );
    },
    AttributionControl: () => {
      if (!React.useContext(MapContext)) {
        throw new Error("Cannot destructure property 'mapLib' of 'object null' as it is null.");
      }
      return <span aria-label="map attribution" />;
    },
  };
});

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
const TOKENS = [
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
  'glow-accent',
  'glow-accent-halo',
];

beforeEach(() => {
  engine.setBearing.mockClear();
  for (const token of TOKENS)
    document.documentElement.style.setProperty(
      token.startsWith('glow') ? `--${token}` : `--map-${token}`,
      'rgb(1, 2, 3)',
    );
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 7),
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

const onLoad = (map: unknown) =>
  (engine.props.onLoad as (e: { target: unknown }) => void)({ target: map });

describe.each(['en', 'he'] as const)(
  'drone view teaser in %s (S6U-16 AC 2, AC 4, AC 6)',
  (lang) => {
    test('the label is always there, and nothing reads as live', () => {
      const { container } = renderWithLocale(
        <DroneView sources={sources} center={[34.95, 31.01]} zoom={15} />,
        { lang },
      );
      expect(
        screen.getByText(
          lang === 'he' ? 'תצוגת רחפן – בפיתוח עתידי' : 'Drone view – in future development',
        ),
      ).toBeInTheDocument();
      expect(container.textContent).not.toMatch(/\bLIVE\b|\bREC\b/);
      expect(screen.queryByRole('img')).toBeNull();
    });

    test('a low oblique camera, not interactive, with the attribution of the base map', () => {
      renderWithLocale(<DroneView sources={sources} center={[34.95, 31.01]} zoom={15} />, { lang });
      expect(engine.props.initialViewState).toMatchObject({ pitch: 75, zoom: 15 });
      expect(engine.props.interactive).toBe(false);
      expect(screen.getByLabelText('map attribution')).toBeInTheDocument();
    });
  },
);

describe('the orbit (S6U-16 AC 4)', () => {
  test('turns the camera around the center frame by frame while motion is allowed', () => {
    let clock = 0;
    const timer = { now: () => clock };
    renderWithLocale(
      <DroneView sources={sources} center={[34.95, 31.01]} zoom={15} clock={timer as never} />,
    );
    const map = { setBearing: engine.setBearing };
    onLoad(map);
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
    clock = 30_000;
    const tick = vi.mocked(requestAnimationFrame).mock.calls[0]?.[0] as () => void;
    act(() => tick());
    expect(engine.setBearing).toHaveBeenLastCalledWith(90);
  });

  test('reduced motion: no orbit, a still view', () => {
    window.matchMedia = vi
      .fn()
      .mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;
    renderWithLocale(<DroneView sources={sources} center={[34.95, 31.01]} zoom={15} />);
    onLoad({ setBearing: engine.setBearing });
    expect(requestAnimationFrame).not.toHaveBeenCalled();
  });

  test('unmounting cancels the orbit (the map is destroyed with the window)', () => {
    const { unmount } = renderWithLocale(
      <DroneView sources={sources} center={[34.95, 31.01]} zoom={15} />,
    );
    onLoad({ setBearing: engine.setBearing });
    unmount();
    // The id of the frame that is pending, not just any cancel.
    expect(cancelAnimationFrame).toHaveBeenCalledWith(7);
  });
});

describe('simulated drone controls (keyboard, modes, pause)', () => {
  const fakeMap = () => ({
    setBearing: engine.setBearing,
    getBearing: vi.fn(() => 0),
    setPitch: vi.fn(),
    getPitch: vi.fn(() => 75),
    zoomTo: vi.fn(),
    getZoom: vi.fn(() => 15),
    panBy: vi.fn(),
    easeTo: vi.fn(),
  });

  test('the initial camera is centered on the search area', () => {
    renderWithLocale(<DroneView sources={sources} center={[34.95, 31.01]} zoom={15} />);
    expect(engine.props.initialViewState).toMatchObject({ longitude: 34.95, latitude: 31.01 });
  });

  test('arrows move the preview and pause the orbit; Shift+arrows rotate', async () => {
    const user = userEvent.setup();
    const map = fakeMap();
    renderWithLocale(<DroneView sources={sources} center={[34.95, 31.01]} zoom={15} />);
    onLoad(map);
    await user.click(screen.getByRole('application'));
    fireEvent.keyDown(screen.getByRole('application'), { key: 'ArrowLeft' });
    expect(map.panBy).toHaveBeenCalledWith([-60, 0], { duration: 0 });
    fireEvent.keyDown(screen.getByRole('application'), { key: 'ArrowRight', shiftKey: true });
    expect(map.setBearing).toHaveBeenCalledWith(15);
    expect(screen.getByRole('button', { name: 'Pause orbit' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('+ and - zoom within range, and the street level mode is closer and lower', async () => {
    const user = userEvent.setup();
    const map = fakeMap();
    renderWithLocale(<DroneView sources={sources} center={[34.95, 31.01]} zoom={15} />);
    onLoad(map);
    fireEvent.keyDown(screen.getByRole('application'), { key: '+' });
    expect(map.zoomTo).toHaveBeenCalledWith(15.5);
    await user.click(screen.getByRole('button', { name: 'Street level (simulated)' }));
    expect(map.easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 17, pitch: 80 }));
  });

  test('pausing the orbit stops the turning until it is resumed', async () => {
    const user = userEvent.setup();
    let clock = 0;
    renderWithLocale(
      <DroneView
        sources={sources}
        center={[34.95, 31.01]}
        zoom={15}
        clock={{ now: () => clock } as never}
      />,
    );
    onLoad(fakeMap());
    const tick = vi.mocked(requestAnimationFrame).mock.calls[0]?.[0] as () => void;
    await user.click(screen.getByRole('button', { name: 'Pause orbit' }));
    engine.setBearing.mockClear();
    clock = 30_000;
    act(() => tick());
    expect(engine.setBearing).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Pause orbit' }));
    act(() => tick());
    expect(engine.setBearing).toHaveBeenCalled();
  });
});
