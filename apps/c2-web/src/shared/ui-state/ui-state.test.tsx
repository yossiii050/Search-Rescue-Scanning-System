import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import {
  createUiStore,
  participantTarget,
  selectedParticipantId,
  UiStateProvider,
  useUiActions,
  useUiState,
} from './ui-state';

describe('UI state store', () => {
  test('a focus request is new every time, also for the same target (FR-711)', () => {
    const { store, actions } = createUiStore();
    expect(store.getState().cameraRequest).toBeUndefined();
    actions.focus('search-area');
    expect(store.getState().cameraRequest).toEqual({ target: 'search-area', id: 1 });
    actions.focus('search-area');
    expect(store.getState().cameraRequest).toEqual({ target: 'search-area', id: 2 });
    actions.focus(participantTarget('p'));
    expect(store.getState().cameraRequest).toEqual({ target: 'participant:p', id: 3 });
  });

  test('starts empty: layers use their own default until the user changes them', () => {
    expect(createUiStore().store.getState().layerVisibility).toEqual({});
  });

  test('each layer is set on its own and leaves the others as they were', () => {
    const { store, actions } = createUiStore();
    actions.setLayerVisible('participants', false);
    actions.setLayerVisible('search-area', true);
    expect(store.getState().layerVisibility).toEqual({ participants: false, 'search-area': true });
    actions.setLayerVisible('participants', true);
    expect(store.getState().layerVisibility).toEqual({ participants: true, 'search-area': true });
  });

  test('setting the same value again does not notify', () => {
    const { store, actions } = createUiStore();
    actions.setLayerVisible('participants', false);
    let notifications = 0;
    store.subscribe(() => (notifications += 1));
    actions.setLayerVisible('participants', false);
    expect(notifications).toBe(0);
  });

  test('is never shared between stores', () => {
    const a = createUiStore();
    const b = createUiStore();
    a.actions.setLayerVisible('participants', false);
    expect(b.store.getState().layerVisibility).toEqual({});
  });
});

describe('selection', () => {
  test('starts with nothing selected; a target is selected and cleared', () => {
    const { store, actions } = createUiStore();
    expect(store.getState().selection).toBeUndefined();
    actions.select(participantTarget('p1'));
    expect(store.getState().selection).toBe('participant:p1');
    actions.select(undefined);
    expect(store.getState().selection).toBeUndefined();
  });

  test('selecting another target replaces the selection; selecting the same again does not notify', () => {
    const { store, actions } = createUiStore();
    actions.select(participantTarget('p1'));
    actions.select(participantTarget('p2'));
    expect(store.getState().selection).toBe('participant:p2');
    let notifications = 0;
    store.subscribe(() => (notifications += 1));
    actions.select(participantTarget('p2'));
    expect(notifications).toBe(0);
  });

  test('selection and layer visibility do not disturb each other', () => {
    const { store, actions } = createUiStore();
    actions.setLayerVisible('participants', false);
    actions.select(participantTarget('p1'));
    expect(store.getState()).toMatchObject({
      layerVisibility: { participants: false },
      selection: 'participant:p1',
    });
    actions.setLayerVisible('participants', true);
    expect(store.getState().selection).toBe('participant:p1');
  });

  test('a target names a participant only when it is one', () => {
    expect(selectedParticipantId(participantTarget('p1'))).toBe('p1');
    expect(selectedParticipantId('search-area')).toBeUndefined();
    expect(selectedParticipantId(undefined)).toBeUndefined();
  });
});

describe('UI state in React', () => {
  function Probe() {
    const hidden = useUiState((s) => s.layerVisibility['participants'] === false);
    const { setLayerVisible } = useUiActions();
    return (
      <button type="button" onClick={() => setLayerVisible('participants', hidden)}>
        {hidden ? 'hidden' : 'shown'}
      </button>
    );
  }

  test('components read and write through the provider', async () => {
    const user = userEvent.setup();
    const uiStore = createUiStore();
    render(
      <UiStateProvider uiStore={uiStore}>
        <Probe />
      </UiStateProvider>,
    );
    await user.click(screen.getByRole('button'));
    expect(screen.getByRole('button')).toHaveTextContent('hidden');
    act(() => uiStore.actions.setLayerVisible('participants', true));
    expect(screen.getByRole('button')).toHaveTextContent('shown');
  });

  test('without a provider it is an error, not a silent default', () => {
    expect(() => render(<Probe />)).toThrow('UiStateProvider');
  });
});

describe('polygon draw mode (S6-20)', () => {
  const samplePolygon = {
    type: 'Polygon' as const,
    coordinates: [
      [
        [34.95, 31.01] as const,
        [34.96, 31.01] as const,
        [34.96, 31.02] as const,
        [34.95, 31.01] as const,
      ],
    ],
  };

  test('starts, completes with monotonic id, and clears polygon results', () => {
    const { store, actions } = createUiStore();
    expect(store.getState().polygonDraw).toBeUndefined();
    expect(store.getState().polygonResult).toBeUndefined();

    actions.startPolygonDraw({ purpose: 'create-task' });
    expect(store.getState().polygonDraw).toEqual({ purpose: 'create-task' });

    actions.completePolygonDraw(samplePolygon);
    expect(store.getState().polygonDraw).toBeUndefined();
    expect(store.getState().polygonResult).toEqual({
      purpose: 'create-task',
      polygon: samplePolygon,
      id: 1,
    });

    actions.clearPolygonResult();
    expect(store.getState().polygonResult).toBeUndefined();
  });

  test('cancelling clears active draw mode without emitting a result; resetForIncident clears both', () => {
    const { store, actions } = createUiStore();
    actions.startPolygonDraw({ purpose: 'edit-task:t1', initialPolygon: samplePolygon });
    actions.cancelPolygonDraw();
    expect(store.getState().polygonDraw).toBeUndefined();
    expect(store.getState().polygonResult).toBeUndefined();

    actions.startPolygonDraw({ purpose: 'create-task' });
    actions.completePolygonDraw(samplePolygon);
    actions.startPolygonDraw({ purpose: 'edit-task:t1', initialPolygon: samplePolygon });
    actions.resetForIncident();
    expect(store.getState().polygonDraw).toBeUndefined();
    expect(store.getState().polygonResult).toBeUndefined();
  });
});

describe('side panel view (S6U-03)', () => {
  test('starts collapsed; showView opens, a second showView of the same view does not notify', () => {
    const { store, actions } = createUiStore();
    expect(store.getState().panelOpen).toBe(false);
    actions.showView('tasks');
    expect(store.getState()).toMatchObject({ activeView: 'tasks', panelOpen: true });
    let notified = 0;
    store.subscribe(() => (notified += 1));
    actions.showView('tasks');
    expect(notified).toBe(0);
  });

  test('toggleView opens another view, collapses on the active one, reopens it again', () => {
    const { store, actions } = createUiStore();
    actions.toggleView('log');
    actions.toggleView('teams');
    expect(store.getState()).toMatchObject({ activeView: 'teams', panelOpen: true });
    actions.toggleView('teams');
    expect(store.getState()).toMatchObject({ activeView: 'teams', panelOpen: false });
    actions.toggleView('teams');
    expect(store.getState().panelOpen).toBe(true);
  });

  test('closePanel keeps the view so focus can return to its item; incident switch resets both', () => {
    const { store, actions } = createUiStore();
    actions.showView('places');
    actions.closePanel();
    expect(store.getState()).toMatchObject({ activeView: 'places', panelOpen: false });
    actions.showView('places');
    actions.resetForIncident();
    expect(store.getState()).toMatchObject({ activeView: undefined, panelOpen: false });
  });
});
