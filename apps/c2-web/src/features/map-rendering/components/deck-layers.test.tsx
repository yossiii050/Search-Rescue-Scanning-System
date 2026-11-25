import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createManualClock } from '../../../test/manual-clock';
import type { LayerDescriptor, ParticipantMarker } from '../../map-layers';
import { DeckLayers } from './deck-layers';

const overlay = vi.hoisted(() => ({ setProps: vi.fn() }));
vi.mock('react-map-gl/maplibre', () => ({ useControl: () => overlay }));
vi.mock('@deck.gl/mapbox', () => ({ MapboxOverlay: class {} }));
vi.mock('../model/icon-atlas', () => ({
  createIconAtlas: () => ({ url: 'data:image/png;base64,AAAA', mapping: {} }),
}));
vi.mock('../../../shared/styles/token-color', () => ({ readTokenRgba: () => [1, 2, 3, 255] }));

// A frame loop the test drives by hand: frames run only when the test says so.
let frames: (() => void)[] = [];
beforeEach(() => {
  frames = [];
  overlay.setProps.mockClear();
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => vi.unstubAllGlobals());

const marker = (lon: number, lat: number): ParticipantMarker => ({
  id: 'a',
  position: [lon, lat],
  shape: 'dot',
  colorToken: '--map-participant-ok',
  isSimulated: false,
  lowAccuracyM: undefined,
});
const layer = (...markers: ParticipantMarker[]): LayerDescriptor[] => [
  { kind: 'participants', id: 'participants', markers },
];
const runFrame = () => {
  const next = frames.shift();
  act(() => next?.());
};
const drawnLonOfLastFrame = () => {
  const call = overlay.setProps.mock.calls.at(-1)?.[0] as {
    layers: { props: { data: { position: number[] }[]; id: string }; id: string }[];
  };
  return call.layers.find((l) => l.id === 'participants-markers')?.props.data[0]?.position[0];
};

describe('DeckLayers frame loop (S1-08 AC 1 and 2)', () => {
  test('nothing is drawn by React state: a frame is scheduled when layers arrive and draws into the engine', () => {
    const clock = createManualClock();
    render(<DeckLayers layers={layer(marker(35, 31))} clock={clock} />);
    expect(frames).toHaveLength(1);
    runFrame();
    expect(overlay.setProps).toHaveBeenCalledTimes(1);
    expect(drawnLonOfLastFrame()).toBe(35);
  });

  test('a position update shows in the very next frame, which already moves the marker', () => {
    const clock = createManualClock();
    const { rerender } = render(<DeckLayers layers={layer(marker(35, 31))} clock={clock} />);
    runFrame();
    clock.advance(1000);
    rerender(<DeckLayers layers={layer(marker(35.001, 31))} clock={clock} />);
    expect(frames).toHaveLength(1); // one frame is scheduled right away
    clock.advance(16);
    runFrame();
    const lon = drawnLonOfLastFrame() ?? 0;
    expect(lon).toBeGreaterThan(35);
    expect(lon).toBeLessThan(35.001);
  });

  test('frames continue while the marker moves and stop once it has arrived, exactly at the last received position', () => {
    const clock = createManualClock();
    const { rerender } = render(<DeckLayers layers={layer(marker(35, 31))} clock={clock} />);
    runFrame();
    clock.advance(1000);
    rerender(<DeckLayers layers={layer(marker(35.001, 31))} clock={clock} />);
    clock.advance(250);
    runFrame();
    expect(frames).toHaveLength(1); // still gliding: the next frame is requested
    clock.advance(10_000);
    runFrame();
    expect(drawnLonOfLastFrame()).toBe(35.001);
    expect(frames).toHaveLength(0); // arrived: the loop stops
  });

  test('an unrelated render does not restart the glide or draw again', () => {
    const clock = createManualClock();
    const layers = layer(marker(35, 31));
    const { rerender } = render(<DeckLayers layers={layers} clock={clock} />);
    runFrame();
    overlay.setProps.mockClear();
    rerender(<DeckLayers layers={layers} clock={clock} />);
    expect(frames).toHaveLength(0);
    expect(overlay.setProps).not.toHaveBeenCalled();
  });
});
