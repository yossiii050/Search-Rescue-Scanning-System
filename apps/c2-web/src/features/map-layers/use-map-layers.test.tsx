import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, test } from 'vitest';
import { createStaticIncidentStore } from '../../test/static-incident-store';
import { createUiStore, UiStateProvider, type UiStore } from '../../shared/ui-state/ui-state';
import { IncidentStoreProvider } from '../incident-state';
import { LAYER_IDS } from './model/layer-descriptors';
import { LEGEND } from './model/legend';
import { useLayerLegend, useMapLayers } from './use-map-layers';

function setup(incident: 'exercise' | 'loading' = 'exercise') {
  const uiStore: UiStore = createUiStore();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <IncidentStoreProvider incidentStore={createStaticIncidentStore(incident, 'x')}>
      <UiStateProvider uiStore={uiStore}>{children}</UiStateProvider>
    </IncidentStoreProvider>
  );
  return { uiStore, wrapper };
}

describe('useMapLayers (S1-09 AC 1)', () => {
  test('every layer is on by default, bottom layer first', () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useMapLayers().map((l) => l.id), { wrapper });
    expect(result.current).toEqual(['search-area', 'reference-points', 'participants']);
  });

  test('turning one layer off removes only that layer and turning it on brings it back', () => {
    const { wrapper, uiStore } = setup();
    const { result } = renderHook(() => useMapLayers().map((l) => l.id), { wrapper });
    act(() => uiStore.actions.setLayerVisible('reference-points', false));
    expect(result.current).toEqual(['search-area', 'participants']);
    act(() => uiStore.actions.setLayerVisible('search-area', false));
    expect(result.current).toEqual(['participants']);
    act(() => uiStore.actions.setLayerVisible('reference-points', true));
    expect(result.current).toEqual(['reference-points', 'participants']);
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
    expect(result.current).toEqual(['participants']);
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
