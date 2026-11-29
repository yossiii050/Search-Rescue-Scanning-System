import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { CameraFocus } from '../model/camera-focus';
import { CameraFocusController } from './camera-focus';

const engine = vi.hoisted(() => ({
  easeTo: vi.fn(),
  current: {} as { getMap: () => unknown } | undefined,
}));
vi.mock('react-map-gl/maplibre', () => ({
  useMap: () => ({ current: engine.current }),
}));

const point = (requestId: number): CameraFocus => ({
  requestId,
  kind: 'point',
  position: [34.95, 31.01],
});

beforeEach(() => {
  engine.easeTo.mockClear();
  const map = {
    easeTo: engine.easeTo,
    getZoom: () => 12,
    getPitch: () => 60,
    getContainer: () => ({ clientWidth: 900, clientHeight: 700 }),
  };
  engine.current = { getMap: () => map };
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;
  // The camera moves one frame after the request: run frames at once.
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    callback();
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => vi.unstubAllGlobals());

describe('CameraFocusController', () => {
  test('does nothing without a request', () => {
    render(<CameraFocusController focus={undefined} />);
    expect(engine.easeTo).not.toHaveBeenCalled();
  });

  test('flies to the target once per request, with the camera duration', () => {
    const { rerender } = render(<CameraFocusController focus={point(1)} durationMs={1200} />);
    expect(engine.easeTo).toHaveBeenCalledTimes(1);
    expect(engine.easeTo).toHaveBeenLastCalledWith(
      expect.objectContaining({ center: [34.95, 31.01], zoom: 16, duration: 1200 }),
    );
    rerender(<CameraFocusController focus={point(1)} durationMs={1200} />);
    expect(engine.easeTo).toHaveBeenCalledTimes(1);
    rerender(<CameraFocusController focus={point(2)} durationMs={1200} />);
    expect(engine.easeTo).toHaveBeenCalledTimes(2);
  });

  test('an area keeps the bearing and the tilt, and fits the view', () => {
    render(
      <CameraFocusController
        focus={{ requestId: 1, kind: 'bounds', bounds: [34.9, 30.97, 35.0, 31.05] }}
      />,
    );
    const call = engine.easeTo.mock.calls[0]?.[0] as Record<string, unknown> & { zoom: number };
    expect(call).not.toHaveProperty('bearing');
    expect(call).not.toHaveProperty('pitch');
    // 0.1° of longitude at this zoom is narrower than the 900 px container
    expect((0.1 / 360) * 512 * 2 ** call.zoom).toBeLessThan(900);
  });

  test('the padding is read when the camera moves, so a panel opened by the same action counts', () => {
    let panelOpen = false;
    const getPadding = () => ({ top: 60, bottom: 0, left: panelOpen ? 440 : 70, right: 0 });
    // The request is made first; the panel opens before the frame is run.
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
      panelOpen = true;
      callback();
      return 1;
    });
    render(<CameraFocusController focus={point(1)} getPadding={getPadding} />);
    expect(engine.easeTo).toHaveBeenCalledWith(
      expect.objectContaining({ padding: { top: 60, bottom: 0, left: 440, right: 0 } }),
    );
  });

  test('top-down mode asks for pitch 0', () => {
    render(<CameraFocusController focus={point(1)} topDown />);
    expect(engine.easeTo).toHaveBeenCalledWith(expect.objectContaining({ pitch: 0 }));
  });

  test('moves without animation when the user prefers reduced motion (duration 0, AC 3)', () => {
    window.matchMedia = vi
      .fn()
      .mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;
    render(<CameraFocusController focus={point(1)} durationMs={1200} />);
    expect(engine.easeTo).toHaveBeenCalledWith(expect.objectContaining({ duration: 0 }));
  });

  test('does nothing while the map is not ready', () => {
    engine.current = undefined;
    render(<CameraFocusController focus={point(1)} />);
    expect(engine.easeTo).not.toHaveBeenCalled();
  });
});
