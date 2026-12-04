import type { OperationsApiClient } from '@sar/api-client';
import type { CoverageItem, Subject } from '@sar/contracts';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { describe, expect, test, vi } from 'vitest';
import { NowProvider } from '../../shared/lib/use-now';
import { createUiStore, UiStateProvider } from '../../shared/ui-state/ui-state';
import { createControllableFeed, flush } from '../../test/controllable-feed';
import { baseFixture, INCIDENT_ID, P1, P2, P3, summary } from '../../test/fixture-builders';
import { createManualClock } from '../../test/manual-clock';
import { CommandsProvider } from '../commands';
import { createIncidentStore, IncidentStoreProvider } from '../incident-state';
import { CoverageSummary } from '../panels';
import { createI18n } from './i18n';
import { TopBar } from './top-bar';

const OPENED = Date.parse('2026-11-25T08:00:00.000Z');

const subject = (id: string, label: string, resolved = false): Subject =>
  ({
    subjectId: id,
    incidentId: INCIDENT_ID,
    displayLabel: label,
    // Fields of higher tiers: the top bar must never show them.
    firstName: 'SECRET-FIRST',
    lastName: 'SECRET-LAST',
    hasPhoto: false,
    ...(resolved
      ? { resolution: { outcome: 'found-alive', resolvedAt: '2026-11-25T09:00:00.000Z' } }
      : {}),
  }) as unknown as Subject;

const ITEM = {
  itemId: 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e01',
  participationId: P1,
  sourceType: 'simulator',
  type: 'area',
  depth: 'thorough',
  quality: 'normal',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [34.95, 31.01],
        [34.951, 31.01],
        [34.951, 31.011],
        [34.95, 31.01],
      ],
    ],
  },
  fromTime: '2026-11-25T08:00:00.000Z',
  toTime: '2026-11-25T08:05:00.000Z',
  sweepWidthM: 20,
} as unknown as CoverageItem;

function setup(
  lang: 'en' | 'he',
  options: {
    subjects?: Subject[];
    withTimes?: boolean;
    feedOpenedAt?: boolean;
    coverage?: boolean;
  } = {},
) {
  const fixture = baseFixture();
  const operationsSnapshot = {
    ...fixture.snapshots.operations,
    participants: [
      summary(P1, 'Searcher 01'),
      summary(P2, 'Searcher 02'),
      { ...summary(P3, 'Searcher 03'), state: 'removed' },
    ],
    subjects: options.subjects ?? [],
  };
  const feed = createControllableFeed({
    info: {
      incidentId: INCIDENT_ID,
      ...(options.feedOpenedAt ? { openedAt: new Date(OPENED).toISOString() } : {}),
      streams: options.coverage
        ? ['telemetry', 'operations', 'coverage']
        : ['telemetry', 'operations'],
    },
    respond: (stream) => {
      if (stream === 'telemetry') return { stream, snapshot: fixture.snapshots.telemetry };
      if (stream === 'operations') return { stream, snapshot: operationsSnapshot };
      return options.coverage
        ? {
            stream,
            snapshot: {
              asOfSeq: 1,
              items: [ITEM],
              stats: {
                searchArea: { coveredPct: 12.5, lowAccuracySharePct: 3.1 },
                tasks: [],
                isEstimate: true,
              },
            },
          }
        : undefined;
    },
  });
  const incidentStore = createIncidentStore(feed);
  const clock = createManualClock(OPENED + 3_723_000);
  const uiStore = createUiStore();
  const operations = options.withTimes
    ? ({
        getIncident: vi.fn(() =>
          Promise.resolve({
            incident: operationsSnapshot.incident,
            openedAt: new Date(OPENED).toISOString(),
            activeParticipantCount: 2,
          }),
        ),
        listIncidents: vi.fn(() => Promise.resolve({ items: [] })),
      } as unknown as OperationsApiClient)
    : undefined;
  const i18n = createI18n({ stored: lang, preferred: [] });
  const tree = (
    <IncidentStoreProvider incidentStore={incidentStore}>
      <UiStateProvider uiStore={uiStore}>
        <NowProvider clock={clock}>
          <MemoryRouter>
            <TopBar />
            <CoverageSummary />
          </MemoryRouter>
        </NowProvider>
      </UiStateProvider>
    </IncidentStoreProvider>
  );
  const view = render(
    <I18nextProvider i18n={i18n}>
      {operations ? <CommandsProvider operations={operations}>{tree}</CommandsProvider> : tree}
    </I18nextProvider>,
  );
  const start = () =>
    act(async () => {
      incidentStore.start();
      await flush();
    });
  return {
    ...view,
    start,
    clock,
    uiStore,
    bar: () =>
      screen.getByRole('group', { name: lang === 'he' ? 'מצב האירוע' : 'Incident status' }),
  };
}

describe.each(['en', 'he'] as const)('top bar in %s (S6U-04)', (lang) => {
  test('shows the incident, elapsed time, coverage, active searchers and stream health', async () => {
    const { start, bar } = setup(lang, { withTimes: true, coverage: true });
    await start();
    const b = within(bar());
    expect(b.getByRole('heading', { level: 1 })).toHaveTextContent('Test incident');
    // Two of three participations are active (one is removed: FR-216).
    expect(b.getByText('2')).toBeInTheDocument();
    expect(await b.findByText('1:02:03')).toBeInTheDocument();
    expect(
      b.getByRole('group', { name: lang === 'he' ? 'מצב חיבור' : 'Connection status' }),
    ).toBeVisible();
  });

  test('the coverage figure equals the one of the Overview panel for the same state (AC 1)', async () => {
    const { start, bar } = setup(lang, { coverage: true });
    await start();
    const overview = screen.getByRole('region', {
      name: lang === 'he' ? 'סיכום כיסוי' : 'Coverage summary',
    });
    const covered = within(overview).getAllByRole('definition')[0];
    const barFigures = within(bar()).getAllByRole('definition');
    // The bar shows the number; the estimate marking is in its label, once (FR-610), not repeated in the value.
    expect(covered).toHaveTextContent('12.5%');
    expect(barFigures.some((d) => d.textContent === '12.5%')).toBe(true);
    expect(within(bar()).getAllByText(/estimate|הערכה/)).toHaveLength(1);
  });

  test('without coverage the figure is a dash, never a made-up 0 %', async () => {
    const { start, bar } = setup(lang);
    await start();
    expect(
      within(bar())
        .getAllByRole('definition')
        .some((d) => d.textContent === '—'),
    ).toBe(true);
    expect(within(bar()).queryByText(/0\.0%/)).toBeNull();
  });

  test('shows the first unresolved subject with +N, and only its display label (AC 2)', async () => {
    const { start, bar } = setup(lang, {
      subjects: [
        subject('s1', 'Resolved one', true),
        subject('s2', 'Dana'),
        subject('s3', 'Noam'),
        subject('s4', 'Lior'),
      ],
    });
    await start();
    const b = within(bar());
    expect(b.getByText('Dana')).toBeInTheDocument();
    expect(b.getByText('+2')).toBeInTheDocument();
    expect(b.queryByText(/SECRET/)).toBeNull();
    expect(b.queryByText('Resolved one')).toBeNull();
  });

  test('all subjects resolved and no subjects are told apart', async () => {
    const first = setup(lang, { subjects: [subject('s1', 'A', true)] });
    await first.start();
    expect(
      within(first.bar()).getByText(lang === 'he' ? 'כל הנעדרים טופלו' : 'All subjects resolved'),
    ).toBeInTheDocument();
    first.unmount();
    const second = setup(lang);
    await second.start();
    expect(
      within(second.bar()).getByText(lang === 'he' ? 'אין נעדר' : 'No subject'),
    ).toBeInTheDocument();
  });

  test('clicking the subject opens the Subjects view', async () => {
    const user = userEvent.setup();
    const { start, bar, uiStore } = setup(lang, { subjects: [subject('s2', 'Dana')] });
    await start();
    await user.click(within(bar()).getByRole('button', { name: /subjects|הנעדרים/ }));
    expect(uiStore.store.getState()).toMatchObject({ activeView: 'subjects', panelOpen: true });
  });

  test('without REST (the recorded run) the elapsed time comes from what the feed reports', async () => {
    const { start, bar } = setup(lang, { feedOpenedAt: true });
    await start();
    expect(within(bar()).getByText('1:02:03')).toBeInTheDocument();
  });

  test('the elapsed time follows the injected clock, one tick per second', async () => {
    const { start, clock, bar } = setup(lang, { withTimes: true });
    await start();
    expect(await within(bar()).findByText('1:02:03')).toBeInTheDocument();
    act(() => clock.advance(1000));
    expect(within(bar()).getByText('1:02:04')).toBeInTheDocument();
  });
});

describe('figures do not shift the layout (AC 3)', () => {
  // jsdom has no layout: the contract is asserted on the CSS source; the browser check measures it.
  const css = readFileSync(
    resolve(process.cwd(), 'src/features/app-shell/top-bar.module.css'),
    'utf8',
  );

  test('live figures use tabular digits and a reserved width', () => {
    expect(css).toMatch(/\.value\s*\{[^}]*font-variant-numeric:\s*tabular-nums/);
    for (const name of ['time', 'percent', 'count'])
      expect(css).toMatch(new RegExp(`\\.${name}\\s*\\{[^}]*min-inline-size:\\s*\\d+ch`));
  });
});

describe.each(['en', 'he'] as const)('top bar alerts & openedAt in %s (S7-26)', (lang) => {
  test('cross-incident indicator counts only other incidents and switches on click (AC 1, AC 2, FR-710)', async () => {
    const user = userEvent.setup();
    const OTHER_INCIDENT = '99999999-9999-4999-8999-999999999999';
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
    const uiStore = createUiStore();
    const clock = createManualClock(OPENED + 60_000);
    const operations = {
      getIncident: vi.fn(() =>
        Promise.resolve({
          incident: fixture.snapshots.operations.incident,
          openedAt: new Date(OPENED).toISOString(),
          activeParticipantCount: 1,
        }),
      ),
      getAlertsSummary: vi.fn(() =>
        Promise.resolve({
          items: [
            { incidentId: INCIDENT_ID, unacknowledgedCritical: 3, openWarnings: 1 },
            { incidentId: OTHER_INCIDENT, unacknowledgedCritical: 2, openWarnings: 0 },
          ],
        }),
      ),
      listIncidents: vi.fn(() => Promise.resolve({ items: [] })),
    } as unknown as OperationsApiClient;
    const i18n = createI18n({ stored: lang, preferred: [] });
    let currentPath = `/incidents/${INCIDENT_ID}`;
    const { useLocation } = await import('react-router');
    function LocationSpy() {
      currentPath = useLocation().pathname;
      return null;
    }

    render(
      <I18nextProvider i18n={i18n}>
        <CommandsProvider operations={operations} clock={clock}>
          <IncidentStoreProvider incidentStore={incidentStore}>
            <UiStateProvider uiStore={uiStore}>
              <NowProvider clock={clock}>
                <MemoryRouter initialEntries={[currentPath]}>
                  <TopBar />
                  <LocationSpy />
                </MemoryRouter>
              </NowProvider>
            </UiStateProvider>
          </IncidentStoreProvider>
        </CommandsProvider>
      </I18nextProvider>,
    );

    await act(async () => {
      incidentStore.start();
      await flush();
    });

    const otherBtn = await screen.findByRole('button', {
      name: lang === 'he' ? /אירועים אחרים/ : /other incidents/i,
    });
    // Counts only the other incident (2), excluding the current incident (3).
    expect(otherBtn).toHaveTextContent('2');

    await user.click(otherBtn);
    expect(currentPath).toBe(`/incidents/${OTHER_INCIDENT}`);
  });

  test('elapsed time uses IncidentSummary.openedAt and the server clock (AC 4, ICD-002 §2.1)', async () => {
    const fixture = baseFixture();
    const summaryOpened = Date.parse('2026-11-25T07:30:00.000Z');
    const opsSnapshot = {
      ...fixture.snapshots.operations,
      incident: {
        ...fixture.snapshots.operations.incident,
        openedAt: new Date(summaryOpened).toISOString(),
      },
    };
    const feed = createControllableFeed({
      info: { incidentId: INCIDENT_ID, streams: ['telemetry', 'operations'] },
      respond: (stream) =>
        stream === 'telemetry'
          ? { stream, snapshot: fixture.snapshots.telemetry }
          : stream === 'operations'
            ? { stream, snapshot: opsSnapshot }
            : undefined,
    });
    const incidentStore = createIncidentStore(feed);
    const uiStore = createUiStore();
    // Server clock is 2h 05m 07s after IncidentSummary.openedAt (no REST call needed).
    const clock = createManualClock(summaryOpened + (2 * 3600 + 5 * 60 + 7) * 1000);
    const i18n = createI18n({ stored: lang, preferred: [] });

    render(
      <I18nextProvider i18n={i18n}>
        <IncidentStoreProvider incidentStore={incidentStore}>
          <UiStateProvider uiStore={uiStore}>
            <NowProvider clock={clock}>
              <MemoryRouter>
                <TopBar />
              </MemoryRouter>
            </NowProvider>
          </UiStateProvider>
        </IncidentStoreProvider>
      </I18nextProvider>,
    );

    await act(async () => {
      incidentStore.start();
      await flush();
    });

    expect(screen.getByText('2:05:07')).toBeInTheDocument();
  });
});
