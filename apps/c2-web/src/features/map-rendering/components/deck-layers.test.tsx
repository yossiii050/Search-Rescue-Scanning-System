import { act, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createManualClock } from '../../../test/manual-clock';
import type { LayerDescriptor, ParticipantMarker } from '../../map-layers';
import { DeckLayers } from './deck-layers';

const overlay = vi.hoisted(() => ({ setProps: vi.fn() }));
const map = vi.hoisted(() => ({
  on: vi.fn(),
  off: vi.fn(),
  queryTerrainElevation: vi.fn(() => 120 as number | null),
}));
vi.mock('react-map-gl/maplibre', () => ({
  useControl: () => overlay,
  useMap: () => ({ current: { getMap: () => map } }),
}));
vi.mock('@deck.gl/mapbox', () => ({ MapboxOverlay: class {} }));
vi.mock('../model/icon-atlas', () => ({
  createIconAtlas: () => ({ url: 'data:image/png;base64,AAAA', mapping: {} }),
}));
vi.mock('../../../shared/styles/token-color', () => ({
  readTokenRgba: () => [1, 2, 3, 255],
  readTokenNumber: () => 0.6,
}));

// A frame loop the test drives by hand: frames run only when the test says so.
let frames: (() => void)[] = [];
let nextId = 1;
const pending = new Map<number, () => void>();
beforeEach(() => {
  frames = [];
  pending.clear();
  overlay.setProps.mockClear();
  map.on.mockClear();
  map.off.mockClear();
  // Like a browser: a cancelled frame never runs.
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    const id = nextId++;
    pending.set(id, callback);
    frames.push(callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    const callback = pending.get(id);
    pending.delete(id);
    frames = frames.filter((frame) => frame !== callback);
  });
});
afterEach(() => vi.unstubAllGlobals());

const marker = (lon: number, lat: number): ParticipantMarker => ({
  id: 'a',
  position: [lon, lat],
  shape: 'dot',
  colorToken: '--map-participant-ok',
  isSimulated: false,
  isSelected: false,
  lowAccuracyM: undefined,
  badges: [],
  badgesMore: 0,
  dimmed: false,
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
    const drawCalls = overlay.setProps.mock.calls.filter(
      ([props]) => 'layers' in (props as object),
    );
    expect(drawCalls).toHaveLength(1);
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

  test('still draws when React mounts, unmounts, and mounts the component again (Strict Mode)', () => {
    const clock = createManualClock();
    render(
      <StrictMode>
        <DeckLayers layers={layer(marker(35, 31))} clock={clock} />
      </StrictMode>,
    );
    expect(frames).toHaveLength(1); // one loop, not a leaked one and a new one
    runFrame();
    expect(overlay.setProps).toHaveBeenCalled();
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

describe('DeckLayers on the terrain', () => {
  const heightOfLastFrame = () => {
    const call = overlay.setProps.mock.calls.at(-1)?.[0] as {
      layers: { id: string; props: { data: { position: number[] }[] } }[];
    };
    return call.layers.find((l) => l.id === 'participants-markers')?.props.data[0]?.position[2];
  };

  test('markers are drawn at the height of the terrain under them', () => {
    render(<DeckLayers layers={layer(marker(35, 31))} clock={createManualClock()} />);
    runFrame();
    expect(map.queryTerrainElevation).toHaveBeenCalledWith([35, 31]);
    expect(heightOfLastFrame()).toBe(120);
  });

  test('where the terrain is not known yet the marker is drawn at 0 and moves up when the map settles', () => {
    map.queryTerrainElevation.mockReturnValue(null);
    render(<DeckLayers layers={layer(marker(35, 31))} clock={createManualClock()} />);
    runFrame();
    expect(heightOfLastFrame()).toBe(0);

    map.queryTerrainElevation.mockReturnValue(300);
    const settled = map.on.mock.calls.find(([event]) => event === 'idle')?.[1] as () => void;
    act(() => settled());
    runFrame();
    expect(heightOfLastFrame()).toBe(300);
  });

  test('stops listening to the map when it unmounts', () => {
    const { unmount } = render(
      <DeckLayers layers={layer(marker(35, 31))} clock={createManualClock()} />,
    );
    unmount();
    expect(map.off).toHaveBeenCalledWith('idle', expect.any(Function));
  });
});

describe('DeckLayers: the glowing trail (S6U-09 AC 4)', () => {
  const trail: LayerDescriptor = {
    kind: 'selected-trail',
    id: 'selected-trail',
    participationId: 'p1',
    path: [
      [35, 31],
      [35.1, 31],
    ],
  };
  const trailIds = () =>
    (overlay.setProps.mock.calls.at(-1)?.[0] as { layers: { id: string }[] }).layers
      .map((l) => l.id)
      .filter((id) => id.startsWith('selected-trail'));
  const trailWidth = () => {
    const call = overlay.setProps.mock.calls.at(-1)?.[0] as { layers: { id: string }[] };
    return call.layers.find((l) => l.id === 'selected-trail-core');
  };

  test('draws in over 600 ms, then the frame loop stops; the line ends at the last position', () => {
    const clock = createManualClock();
    render(<DeckLayers layers={[trail]} clock={clock} />);
    runFrame();
    expect(trailIds()).toEqual(['selected-trail-halo', 'selected-trail-core']);
    expect(frames).toHaveLength(1); // still drawing in: another frame is requested
    clock.advance(10_000);
    runFrame();
    expect(frames).toHaveLength(0); // drawn in: the loop stops
    const core = trailWidth() as unknown as { props: { data: { path: number[][] }[] } };
    expect(core.props.data[0]?.path.at(-1)?.slice(0, 2)).toEqual([35.1, 31]);
  });

  test('the fading trail is drawn below the participant markers, where the live trail was (design §4.6)', () => {
    const clock = createManualClock();
    const markers = layer(marker(35.05, 31));
    const { rerender } = render(<DeckLayers layers={[trail, ...markers]} clock={clock} />);
    clock.advance(10_000);
    runFrame();
    rerender(<DeckLayers layers={markers} clock={clock} />);
    runFrame();
    const ids = (
      overlay.setProps.mock.calls.at(-1)?.[0] as { layers: { id: string }[] }
    ).layers.map((l) => l.id);
    const fading = ids.indexOf('selected-trail-core');
    expect(fading).toBeGreaterThanOrEqual(0);
    expect(fading).toBeLessThan(ids.indexOf('participants-markers'));
  });

  test('when the selection ends the trail fades out over the base duration, then is gone', () => {
    const clock = createManualClock();
    const { rerender } = render(<DeckLayers layers={[trail]} clock={clock} />);
    clock.advance(10_000);
    runFrame();
    rerender(<DeckLayers layers={[]} clock={clock} />);
    runFrame();
    expect(trailIds()).toEqual(['selected-trail-halo', 'selected-trail-core']); // still fading
    clock.advance(10_000);
    runFrame();
    expect(trailIds()).toEqual([]);
    expect(frames).toHaveLength(0);
  });

  test('the trail is cancelled when the component unmounts', () => {
    const clock = createManualClock();
    const { unmount } = render(<DeckLayers layers={[trail]} clock={clock} />);
    expect(frames).toHaveLength(1);
    unmount();
    expect(frames).toHaveLength(0);
  });
});

describe('DeckLayers: layers that do not move', () => {
  const searchArea: LayerDescriptor = {
    kind: 'search-area',
    id: 'search-area',
    rings: [
      [
        [35, 31],
        [35.01, 31],
        [35, 31],
      ],
    ],
    colorToken: '--map-search-area',
  };
  const lastLayer = (id: string) => {
    const call = overlay.setProps.mock.calls.at(-1)?.[0] as { layers: { id: string }[] };
    return call.layers.find((l) => l.id === id);
  };

  test('the search area is not rebuilt on every animation frame, only when the terrain settles', () => {
    const clock = createManualClock();
    const { rerender } = render(
      <DeckLayers layers={[searchArea, ...layer(marker(35, 31))]} clock={clock} />,
    );
    runFrame();
    const first = lastLayer('search-area-outline');
    clock.advance(1000);
    rerender(<DeckLayers layers={[searchArea, ...layer(marker(35.001, 31))]} clock={clock} />);
    clock.advance(100);
    runFrame();
    expect(lastLayer('search-area-outline')).toBe(first); // a marker moved, the outline did not

    const settled = map.on.mock.calls.find(([event]) => event === 'idle')?.[1] as () => void;
    act(() => settled());
    runFrame();
    expect(lastLayer('search-area-outline')).not.toBe(first); // the terrain may have changed
  });

  test('only the area is drawn when no layer needs the marker sprite sheet', () => {
    render(<DeckLayers layers={[searchArea]} clock={createManualClock()} />);
    runFrame();
    expect(lastLayer('search-area-outline')).toBeDefined();
  });
});

describe('DeckLayers: picking a participant on the map (S1-10 AC 1)', () => {
  const clickHandler = () =>
    overlay.setProps.mock.calls
      .map(([props]) => (props as { onClick?: (info: unknown) => void }).onClick)
      .find(Boolean) as (info: unknown) => void;

  test('a click on a marker reports the participant, a click on bare map reports none', () => {
    const picked: (string | undefined)[] = [];
    render(
      <DeckLayers
        layers={layer(marker(35, 31))}
        clock={createManualClock()}
        onSelect={(id) => picked.push(id)}
      />,
    );
    clickHandler()({ layer: { id: 'participants-markers' }, object: { marker: { id: 'a' } } });
    clickHandler()({});
    expect(picked).toEqual(['a', undefined]);
  });

  test('uses the latest callback without installing a new click handler', () => {
    const first: (string | undefined)[] = [];
    const second: (string | undefined)[] = [];
    const { rerender } = render(
      <DeckLayers
        layers={layer(marker(35, 31))}
        clock={createManualClock()}
        onSelect={(id) => first.push(id)}
      />,
    );
    const handler = clickHandler();
    rerender(
      <DeckLayers
        layers={layer(marker(35, 31))}
        clock={createManualClock()}
        onSelect={(id) => second.push(id)}
      />,
    );
    handler({ layer: { id: 'participants-markers' }, object: { marker: { id: 'a' } } });
    expect(first).toEqual([]);
    expect(second).toEqual(['a']);
  });
});
