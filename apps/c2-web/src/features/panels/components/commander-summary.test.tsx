import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import type { Alert, IncidentTask, Subject } from '@sar/contracts';
import { createStore } from 'zustand/vanilla';
import { createControllableFeed, flush } from '../../../test/controllable-feed';
import { baseFixture, INCIDENT_ID } from '../../../test/fixture-builders';
import { createStaticIncidentStore } from '../../../test/static-incident-store';
import { renderWithLocale } from '../../../test/render-with-locale';
import {
  createIncidentStore,
  IncidentStoreProvider,
  type IncidentState,
  type Participant,
} from '../../incident-state';
import { createUiStore, UiStateProvider } from '../../../shared/ui-state/ui-state';
import { countByState, countOutOfContact } from '../model/commander-summary';
import { CommanderSummary } from './commander-summary';

describe('CommanderSummary (FR-706)', () => {
  test.each([
    { lang: 'en' as const, title: 'Commander summary', critical: 'Critical' },
    { lang: 'he' as const, title: 'תמונת מצב למפקד', critical: 'קריטיות' },
  ])(
    'shows participants per state, open alerts, and unresolved subjects, and updates live in $lang',
    async ({ lang, title, critical }) => {
      const fixture = baseFixture();
      const feed = createControllableFeed({
        info: { incidentId: INCIDENT_ID, streams: ['telemetry', 'operations'] },
        respond: (stream) =>
          stream === 'telemetry'
            ? { stream, snapshot: fixture.snapshots.telemetry }
            : stream === 'operations'
              ? { stream, snapshot: fixture.snapshots.operations }
              : undefined,
      });
      const incidentStore = createIncidentStore(feed);
      renderWithLocale(
        <IncidentStoreProvider incidentStore={incidentStore}>
          <CommanderSummary />
        </IncidentStoreProvider>,
        { lang },
      );
      await act(async () => {
        incidentStore.start();
        await flush();
      });

      const region = screen.getByRole('region', { name: title });
      const expected = countByState(
        incidentStore.store.getState().participantIds,
        incidentStore.store.getState().participants,
      );
      expect(expected.length).toBeGreaterThan(0);
      const terms = within(region).getAllByRole('term');
      const definitions = within(region).getAllByRole('definition');
      expect(definitions.slice(0, expected.length).map((d) => d.textContent)).toEqual(
        expected.map(([, count]) => String(count)),
      );
      const criticalValue = () => definitions[terms.findIndex((x) => x.textContent === critical)];
      expect(criticalValue()).toHaveTextContent('0');

      act(() => {
        feed.emit({
          type: 'alert.upserted.v1',
          incidentId: INCIDENT_ID,
          stream: 'operations',
          seq: fixture.snapshots.operations.asOfSeq + 1,
          time: '2026-11-25T08:16:00.000Z',
          data: {
            alertId: 'a1000000-0000-4000-8000-000000000001',
            incidentId: INCIDENT_ID,
            type: 'sos',
            level: 'critical',
            state: 'open',
            raisedAt: '2026-11-25T08:16:00.000Z',
            data: {},
            version: 1,
          },
        });
      });

      expect(criticalValue()).toHaveTextContent('1');
    },
  );

  const RESOLVED = 'b1000000-0000-4000-8000-000000000001';
  const MISSING = 'b1000000-0000-4000-8000-000000000002';
  const TASK = 't1000000-0000-4000-8000-000000000001';

  function mountSummary(coverageStatus: 'live' | 'failed', uiStore = createUiStore()) {
    const base = createStaticIncidentStore('exercise', INCIDENT_ID);
    const state = {
      ...base.store.getState(),
      subjects: {
        [RESOLVED]: { displayLabel: 'Avi', resolution: { outcome: 'found-alive' } } as Subject,
        [MISSING]: { displayLabel: 'Dana' } as Subject,
      },
      subjectIds: [RESOLVED, MISSING],
      tasks: { [TASK]: { taskId: TASK, name: 'Ridge', state: 'in-progress' } as IncidentTask },
      taskIds: [TASK],
      alerts: { w: { alertId: 'w', level: 'warning', state: 'open' } as Alert },
      alertIds: ['w'],
      coverage: {
        items: {},
        stats: {
          searchArea: { coveredPct: 10, lowAccuracySharePct: 0 },
          tasks: [{ taskId: TASK, coveredPct: 40, lowAccuracySharePct: 0 }],
          isEstimate: true as const,
        },
      },
      streams: {
        ...base.store.getState().streams,
        coverage: { status: coverageStatus, lastSeq: undefined },
      },
    };
    renderWithLocale(
      <UiStateProvider uiStore={uiStore}>
        <IncidentStoreProvider
          incidentStore={{ ...base, store: createStore<IncidentState>(() => state) }}
        >
          <CommanderSummary />
        </IncidentStoreProvider>
      </UiStateProvider>,
      { lang: 'en' },
    );
    return screen.getByRole('region', { name: 'Commander summary' });
  }

  test('counts warnings, lists only unresolved subjects, and marks task coverage as an estimate', () => {
    // `live` with no items is the empty state: the task figure of the statistics still shows.
    const region = mountSummary('live');

    const terms = within(region).getAllByRole('term');
    const definitions = within(region).getAllByRole('definition');
    const warnings = definitions[terms.findIndex((x) => x.textContent === 'Warnings')];
    expect(warnings).toHaveTextContent('1');
    expect(within(region).getByText('Dana')).toBeInTheDocument();
    expect(within(region).queryByText('Avi')).not.toBeInTheDocument();
    expect(definitions.at(-1)).toHaveTextContent('40.0%');
    expect(definitions.at(-1)).toHaveTextContent('(estimate)');
  });

  test('does not state a task figure when coverage could not be loaded', () => {
    const region = mountSummary('failed');

    expect(within(region).getByText('Coverage could not be loaded.')).toBeInTheDocument();
    expect(region.textContent).not.toMatch(/%|No coverage yet/);
  });

  test('marks a figure that needs attention and opens its view from the tile (S14-02)', async () => {
    const user = userEvent.setup();
    const uiStore = createUiStore();
    mountSummary('live', uiStore);

    await user.click(screen.getByRole('button', { name: 'Warnings: 1. Show' }));

    expect(uiStore.store.getState()).toMatchObject({ activeView: 'alerts', panelOpen: true });
    expect(screen.queryByRole('button', { name: /^Critical/ })).not.toBeInTheDocument();
  });

  test('draws the task coverage as a bar whose name says that it is an estimate (FR-610)', () => {
    const region = mountSummary('live');

    expect(within(region).getByRole('progressbar', { name: 'Ridge (estimate)' })).toHaveAttribute(
      'value',
      '40',
    );
  });
});

describe('countOutOfContact', () => {
  const participant = (state: string, commStatus: string) =>
    ({ summary: { state }, commStatus }) as unknown as Participant;

  test('counts people who are still in the incident and not reporting', () => {
    const participants = {
      a: participant('scanning', 'live'),
      b: participant('scanning', 'no-comms'),
      c: participant('paused', 'lost-contact'),
      d: participant('checked-out', 'lost-contact'),
    };

    expect(countOutOfContact(Object.keys(participants), participants)).toBe(2);
  });
});
