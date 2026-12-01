import type { OperationsApiClient } from '@sar/api-client';
import type { IncidentListItem } from '@sar/contracts';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { describe, expect, test, vi } from 'vitest';
import { NowProvider } from '../../shared/lib/use-now';
import { createUiStore, UiStateProvider } from '../../shared/ui-state/ui-state';
import { createControllableFeed, type ControllableFeed } from '../../test/controllable-feed';
import { P1, P2, position, summary } from '../../test/fixture-builders';
import { createStaticIncidentStore } from '../../test/static-incident-store';
import { CommandsProvider } from '../commands';
import { IncidentStoreProvider } from '../incident-state';
import type { FeedHealth, LiveIncidentFeed } from '../live-feed';
import { AppRoutes } from './app-routes';
import { FeedHealthProvider } from './feed-health-context';
import { createI18n } from './i18n';
import { IncidentFeedFactoryProvider } from './incident-feed-factory';

vi.mock('../map-rendering', () => ({
  MapCanvas: () => <div role="region" aria-label="Map stub" />,
}));

const INC_A = '11111111-1111-4111-8111-111111111111';
const INC_B = '22222222-2222-4222-8222-222222222222';

function makeIncidentSummary(id: string, name: string) {
  return {
    incidentId: id,
    name,
    mode: 'exercise' as const,
    state: 'open' as const,
    primaryReferencePoint: { lat: 31.01, lon: 34.95 },
    searchArea: { type: 'Point' as const, coordinates: [34.95, 31.01] as [number, number] },
    searchAreaShape: { type: 'circle' as const, radiusM: 500 },
    version: 1,
  };
}

function makeListItem(id: string, name: string): IncidentListItem {
  return {
    incident: makeIncidentSummary(id, name),
    openedAt: '2026-11-27T08:00:00.000Z',
    activeParticipantCount: 1,
  };
}

describe('incident switching state isolation (S5-14 AC 3, FR-710)', () => {
  test('switching from Incident A to Incident B clears previous participants and selection', async () => {
    const user = userEvent.setup();
    const feedA = createControllableFeed({
      info: { incidentId: INC_A, streams: ['operations', 'telemetry'] },
      respond: (stream) => {
        if (stream === 'operations') {
          return {
            stream: 'operations',
            snapshot: {
              asOfSeq: 1,
              incident: makeIncidentSummary(INC_A, 'Incident Alpha'),
              participants: [summary(P1, 'Alpha Searcher')],
            },
          };
        }
        return {
          stream: 'telemetry',
          snapshot: {
            asOfSeq: 1,
            participants: [
              { participationId: P1, commStatus: 'ok', position: position(P1, 31.01) },
            ],
          },
        };
      },
    });
    const feedB = createControllableFeed({
      info: { incidentId: INC_B, streams: ['operations', 'telemetry'] },
    });
    const feedsById: Record<string, ControllableFeed> = { [INC_A]: feedA, [INC_B]: feedB };

    const operations = {
      getIncident: vi.fn(() => new Promise(() => undefined)),
      listIncidents: vi.fn(() =>
        Promise.resolve({
          items: [makeListItem(INC_A, 'Incident Alpha'), makeListItem(INC_B, 'Incident Beta')],
        }),
      ),
    } as unknown as OperationsApiClient;

    const uiStore = createUiStore();
    const i18n = createI18n({ stored: 'en', preferred: [] });

    render(
      <I18nextProvider i18n={i18n}>
        <CommandsProvider operations={operations}>
          <IncidentFeedFactoryProvider createFeedForIncident={(id) => feedsById[id] ?? feedA}>
            <IncidentStoreProvider incidentStore={createStaticIncidentStore('loading', INC_A)}>
              <UiStateProvider uiStore={uiStore}>
                <NowProvider>
                  <MemoryRouter initialEntries={[`/incidents/${INC_A}`]}>
                    <AppRoutes />
                  </MemoryRouter>
                </NowProvider>
              </UiStateProvider>
            </IncidentStoreProvider>
          </IncidentFeedFactoryProvider>
        </CommandsProvider>
      </I18nextProvider>,
    );

    await user.click(await screen.findByRole('button', { name: 'Searchers' }));
    const alphaButton = await screen.findByRole('button', { name: /Alpha Searcher/ });
    await user.click(alphaButton);
    expect(uiStore.store.getState().selection).toBe(`participant:${P1}`);

    // Switch to Incident B via the incident switcher
    const switcher = await screen.findByRole('combobox', { name: 'Switch incident' });
    await user.selectOptions(switcher, INC_B);

    // While Incident B is still loading, Incident A's participant & selection are already gone and feedA is unsubscribed
    await waitFor(() => {
      expect(screen.queryByText(/Alpha Searcher/)).not.toBeInTheDocument();
    });
    expect(uiStore.store.getState().selection).toBeUndefined();
    expect(feedA.subscribers()).toBe(0);

    // Resolve Incident B snapshots
    await waitFor(() => {
      expect(feedB.pending.length).toBeGreaterThanOrEqual(2);
    });
    feedB.pending
      .find((p) => p.stream === 'operations')
      ?.resolve({
        stream: 'operations',
        snapshot: {
          asOfSeq: 1,
          incident: makeIncidentSummary(INC_B, 'Incident Beta'),
          participants: [summary(P2, 'Beta Searcher')],
        },
      });
    feedB.pending
      .find((p) => p.stream === 'telemetry')
      ?.resolve({
        stream: 'telemetry',
        snapshot: {
          asOfSeq: 1,
          participants: [{ participationId: P2, commStatus: 'ok', position: position(P2, 31.02) }],
        },
      });

    // The panel collapses when the incident changes: open the Searchers view again.
    await user.click(await screen.findByRole('button', { name: 'Searchers' }));
    expect(await screen.findByRole('button', { name: /Beta Searcher/ })).toBeInTheDocument();
    expect(screen.queryByText(/Alpha Searcher/)).not.toBeInTheDocument();
  });
});

function makeHealthFeed(health: FeedHealth): LiveIncidentFeed {
  return {
    describe: () => Promise.resolve({ incidentId: 'missing', streams: ['operations'] }),
    subscribe: () => () => undefined,
    loadSnapshot: () => new Promise(() => undefined),
    getHealth: () => health,
    subscribeHealth: () => () => undefined,
  };
}

describe.each([
  {
    lang: 'en',
    dir: 'ltr',
    notFound: 'Incident not found',
    lookupUnavailable: 'Incident lookup temporarily unavailable, retrying',
  },
  {
    lang: 'he',
    dir: 'rtl',
    notFound: 'האירוע לא נמצא',
    lookupUnavailable: 'בדיקת האירוע אינה זמינה זמנית, מנסה שוב',
  },
])(
  'hub error codes in $lang ($dir) (S5-14 AC 4, ICD-002 §2.2 rule 3)',
  ({ lang, dir, notFound, lookupUnavailable }) => {
    test('renders translated incident.not-found notice', () => {
      const i18n = createI18n({ stored: lang, preferred: [] });
      const feed = makeHealthFeed({
        connection: 'disconnected',
        streams: { telemetry: 'idle', operations: 'idle', coverage: 'idle' },
        serverClockOffsetMs: 0,
        hubErrorCode: 'incident.not-found',
      });

      render(
        <I18nextProvider i18n={i18n}>
          <FeedHealthProvider feed={feed}>
            <IncidentStoreProvider incidentStore={createStaticIncidentStore('loading', 'missing')}>
              <UiStateProvider uiStore={createUiStore()}>
                <MemoryRouter initialEntries={['/incidents/missing']}>
                  <AppRoutes />
                </MemoryRouter>
              </UiStateProvider>
            </IncidentStoreProvider>
          </FeedHealthProvider>
        </I18nextProvider>,
      );

      expect(document.documentElement).toHaveAttribute('dir', dir);
      expect(screen.getByRole('alert')).toHaveTextContent(notFound);
    });

    test('renders translated incident.lookup-unavailable status while retrying', () => {
      const i18n = createI18n({ stored: lang, preferred: [] });
      const feed = makeHealthFeed({
        connection: 'reconnecting',
        streams: { telemetry: 'idle', operations: 'idle', coverage: 'idle' },
        serverClockOffsetMs: 0,
        hubErrorCode: 'incident.lookup-unavailable',
      });

      render(
        <I18nextProvider i18n={i18n}>
          <FeedHealthProvider feed={feed}>
            <IncidentStoreProvider incidentStore={createStaticIncidentStore('loading', 'slow')}>
              <UiStateProvider uiStore={createUiStore()}>
                <MemoryRouter initialEntries={['/incidents/slow']}>
                  <AppRoutes />
                </MemoryRouter>
              </UiStateProvider>
            </IncidentStoreProvider>
          </FeedHealthProvider>
        </I18nextProvider>,
      );

      expect(document.documentElement).toHaveAttribute('dir', dir);
      expect(screen.getByRole('status')).toHaveTextContent(lookupUnavailable);
    });
  },
);
