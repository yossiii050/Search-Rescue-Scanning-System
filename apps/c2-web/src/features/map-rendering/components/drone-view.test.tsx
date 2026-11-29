import { act, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { renderWithLocale } from '../../../test/render-with-locale';
import { DroneView } from './drone-view';

const engine = vi.hoisted(() => ({
  props: {} as Record<string, unknown>,
  setBearing: vi.fn(),
}));
vi.mock('react-map-gl/maplibre', () => ({
  Map: (props: Record<string, unknown> & { children?: ReactNode }) => {
    engine.props = props;
    return <div data-map>{props.children}</div>;
  },
  AttributionControl: () => <span aria-label="map attribution" />,
}));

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
    expect(cancelAnimationFrame).toHaveBeenCalled();
  });
});
