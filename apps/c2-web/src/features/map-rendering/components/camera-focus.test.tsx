import { render } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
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
    getContainer: () => ({ clientWidth: 900, clientHeight: 700 }),
  };
  engine.current = { getMap: () => map };
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;
});

describe('CameraFocusController', () => {
  test('does nothing without a request', () => {
    render(<CameraFocusController focus={undefined} />);
    expect(engine.easeTo).not.toHaveBeenCalled();
  });

  test('moves the camera to the target once per request', () => {
    const { rerender } = render(<CameraFocusController focus={point(1)} />);
    expect(engine.easeTo).toHaveBeenCalledTimes(1);
    expect(engine.easeTo).toHaveBeenLastCalledWith(
      expect.objectContaining({ center: [34.95, 31.01], zoom: 16, duration: 800 }),
    );
    rerender(<CameraFocusController focus={point(1)} />);
    expect(engine.easeTo).toHaveBeenCalledTimes(1);
    rerender(<CameraFocusController focus={point(2)} />);
    expect(engine.easeTo).toHaveBeenCalledTimes(2);
  });

  test('an area is framed north-up and looking straight down, so it fits the view', () => {
    render(
      <CameraFocusController
        focus={{ requestId: 1, kind: 'bounds', bounds: [34.9, 30.97, 35.0, 31.05] }}
      />,
    );
    const call = engine.easeTo.mock.calls[0]?.[0] as {
      zoom: number;
      bearing: number;
      pitch: number;
    };
    expect(call).toMatchObject({ bearing: 0, pitch: 0 });
    // 0.1° of longitude at this zoom is narrower than the 900 px container
    expect((0.1 / 360) * 512 * 2 ** call.zoom).toBeLessThan(900);
  });

  test('a participant keeps the bearing and tilt of the user', () => {
    render(<CameraFocusController focus={point(1)} />);
    const call = engine.easeTo.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(call).not.toHaveProperty('bearing');
    expect(call).not.toHaveProperty('pitch');
  });

  test('moves without animation when the user prefers reduced motion', () => {
    window.matchMedia = vi
      .fn()
      .mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;
    render(<CameraFocusController focus={point(1)} />);
    expect(engine.easeTo).toHaveBeenCalledWith(expect.objectContaining({ duration: 0 }));
  });

  test('does nothing while the map is not ready', () => {
    engine.current = undefined;
    render(<CameraFocusController focus={point(1)} />);
    expect(engine.easeTo).not.toHaveBeenCalled();
  });
});
