import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { createManualClock } from '../../test/manual-clock';
import { createStaticIncidentStore } from '../../test/static-incident-store';
import { P1, P2, position } from '../../test/fixture-builders';
import {
  createUiStore,
  participantTarget,
  UiStateProvider,
  type UiStore,
} from '../../shared/ui-state/ui-state';
import {
  createSelectedTrackStore,
  IncidentStoreProvider,
  SelectedTrackProvider,
} from '../incident-state';
import { LAYER_IDS } from './model/layer-descriptors';
import { LEGEND } from './model/legend';
import { useLayerLegend, useMapLayers } from './use-map-layers';
import { NowProvider } from '../../shared/lib/use-now';

const T0_MS = Date.parse('2026-11-25T08:00:00.000Z');

function setup(incident: 'exercise' | 'loading' = 'exercise') {
  const uiStore: UiStore = createUiStore();
  const clock = createManualClock(T0_MS);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <IncidentStoreProvider incidentStore={createStaticIncidentStore(incident, 'x')}>
      <UiStateProvider uiStore={uiStore}>
        <NowProvider clock={clock}>{children}</NowProvider>
      </UiStateProvider>
    </IncidentStoreProvider>
  );
  return { uiStore, wrapper };
}

describe('useMapLayers (S1-09 AC 1)', () => {
  test('every layer is on by default, bottom layer first', () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useMapLayers().map((l) => l.id), { wrapper });
    expect(result.current).toEqual(['search-area', 'tails', 'reference-points', 'participants']);
  });

  test('turning one layer off removes only that layer and turning it on brings it back', () => {
    const { wrapper, uiStore } = setup();
    const { result } = renderHook(() => useMapLayers().map((l) => l.id), { wrapper });
    act(() => uiStore.actions.setLayerVisible('reference-points', false));
    expect(result.current).toEqual(['search-area', 'tails', 'participants']);
    act(() => uiStore.actions.setLayerVisible('search-area', false));
    expect(result.current).toEqual(['tails', 'participants']);
    act(() => uiStore.actions.setLayerVisible('reference-points', true));
    expect(result.current).toEqual(['tails', 'reference-points', 'participants']);
  });

  test('a layer that stays on keeps its descriptor object when another layer is toggled', () => {
    const { wrapper, uiStore } = setup();
    const { result } = renderHook(() => useMapLayers(), { wrapper });
    const participants = result.current.find((l) => l.id === 'participants');
    act(() => uiStore.actions.setLayerVisible('search-area', false));
    expect(result.current.find((l) => l.id === 'participants')).toBe(participants);
  });

  test('the layers that need the incident wait for it', () => {
    const { wrapper } = setup('loading');
    const { result } = renderHook(() => useMapLayers().map((l) => l.id), { wrapper });
    expect(result.current).toEqual(['tails', 'participants']);
  });
});

describe('selection reaches the markers', () => {
  test('the participant selected in the UI state is the selected marker, and clearing it clears the mark', () => {
    const uiStore = createUiStore();
    const participants = [P1, P2].map((id, index) => ({
      participationId: id,
      commStatus: 'ok',
      position: position(id, 31 + index),
    }));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <IncidentStoreProvider
        incidentStore={createStaticIncidentStore('exercise', 'x', participants)}
      >
        <UiStateProvider uiStore={uiStore}>
          <NowProvider clock={createManualClock(T0_MS)}>{children}</NowProvider>
        </UiStateProvider>
      </IncidentStoreProvider>
    );
    const { result } = renderHook(
      () => {
        const layer = useMapLayers().find((l) => l.id === 'participants');
        return layer?.kind === 'participants'
          ? layer.markers.filter((m) => m.isSelected).map((m) => m.id)
          : [];
      },
      { wrapper },
    );
    expect(result.current).toEqual([]);
    act(() => uiStore.actions.select(participantTarget(P2)));
    expect(result.current).toEqual([P2]);
    act(() => uiStore.actions.select(participantTarget(P1)));
    expect(result.current).toEqual([P1]);
    act(() => uiStore.actions.select('search-area'));
    expect(result.current).toEqual([]);
  });
});

describe('legend model', () => {
  test('has exactly one entry per layer id, in the drawing order', () => {
    expect(LEGEND.map((entry) => entry.layerId)).toEqual([...LAYER_IDS]);
  });
});

describe('useLayerLegend (S1-09 AC 2)', () => {
  test('lists every layer with its symbols and whether it is on', () => {
    const { wrapper, uiStore } = setup();
    const { result } = renderHook(() => useLayerLegend(), { wrapper });
    expect(result.current.map((e) => [e.layerId, e.visible])).toEqual([
      ['search-area', true],
      ['raw-tracks', false],
      ['coverage-gaps', false],
      ['coverage', true],
      ['tasks', true],
      ['tails', true],
      ['reference-points', true],
      ['participants', true],
    ]);
    expect(result.current.every((e) => e.symbols.length > 0)).toBe(true);
    act(() => uiStore.actions.setLayerVisible('participants', false));
    expect(result.current.find((e) => e.layerId === 'participants')?.visible).toBe(false);
    expect(result.current.find((e) => e.layerId === 'search-area')?.visible).toBe(true);
  });

  test('every symbol of the participants layer matches a status the markers can show', () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useLayerLegend(), { wrapper });
    const symbols = result.current.find((e) => e.layerId === 'participants')?.symbols;
    expect(symbols).toEqual(
      expect.arrayContaining([
        'participant-ok',
        'participant-no-comms',
        'participant-lost-contact',
      ]),
    );
  });
});

describe('the glowing trail follows the selection (S6U-09 AC 1 and order)', () => {
  const point = (lon: number, lat: number) =>
    ({
      lon,
      lat,
      status: 'used',
      deviceTime: '2026-11-25T08:00:00.000Z',
      horizontalAccuracyM: 5,
    }) as never;

  test('selecting loads that participant track and draws it before the reference points; deselecting stops loading', async () => {
    const { wrapper, uiStore } = setup();
    const getTracks = vi.fn(() =>
      Promise.resolve({
        tracks: [{ participationId: P1, points: [point(35, 31), point(35.1, 31)] }],
        nextFromTime: '2026-11-25T08:10:00.000Z',
      }),
    );
    const clock = createManualClock(0);
    const selected = createSelectedTrackStore({ client: { getTracks } as never, clock });
    const withTrack = ({ children }: { children: ReactNode }) => (
      <SelectedTrackProvider selectedTrackStore={selected}>
        {wrapper({ children })}
      </SelectedTrackProvider>
    );
    const { result } = renderHook(() => useMapLayers().map((l) => l.id), { wrapper: withTrack });
    expect(getTracks).not.toHaveBeenCalled();

    act(() => uiStore.actions.select(participantTarget(P1)));
    await vi.waitFor(() => expect(result.current).toContain('selected-trail'));
    expect((getTracks.mock.calls as unknown as unknown[][][])[0]?.[1]).toEqual({
      participationId: [P1],
    });
    expect(result.current.indexOf('selected-trail')).toBeLessThan(
      result.current.indexOf('reference-points'),
    );

    act(() => uiStore.actions.select(undefined));
    expect(result.current).not.toContain('selected-trail');
    expect(clock.pending()).toBe(0);
  });
});
