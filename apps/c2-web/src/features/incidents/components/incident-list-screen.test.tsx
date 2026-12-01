import { ApiError, type OperationsApiClient } from '@sar/api-client';
import type { IncidentListItem, IncidentSummary, Me } from '@sar/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, test, vi } from 'vitest';
import { createManualClock, type ManualClock } from '../../../test/manual-clock';
import { renderWithLocale } from '../../../test/render-with-locale';
import { AuthProvider, createAuthStore } from '../../auth';
import { CommandsProvider } from '../../commands';
import { INCIDENT_LIST_POLL_MS, IncidentListScreen } from './incident-list-screen';

const INC_OPEN: IncidentListItem = {
  incident: {
    incidentId: '11111111-1111-4111-8111-111111111111',
    name: 'Galilee Ridge Exercise',
    mode: 'exercise',
    state: 'open',
    subStatus: 'demobilizing',
    type: 'child',
    sensitivity: 'sensitive',
    primaryReferencePoint: { lat: 32.8, lon: 35.4 },
    searchArea: { type: 'Point', coordinates: [35.4, 32.8] },
    searchAreaShape: { type: 'circle', radiusM: 1000 },
    version: 2,
  },
  openedAt: '2026-11-27T08:00:00.000Z',
  activeParticipantCount: 12,
};

const INC_CLOSED: IncidentListItem = {
  incident: {
    incidentId: '22222222-2222-4222-8222-222222222222',
    name: 'Negev Trail Drill',
    mode: 'exercise',
    state: 'closed',
    type: 'adult',
    sensitivity: 'standard',
    primaryReferencePoint: { lat: 30.8, lon: 34.8 },
    searchArea: { type: 'Point', coordinates: [34.8, 30.8] },
    searchAreaShape: { type: 'circle', radiusM: 500 },
    version: 5,
  },
  openedAt: '2026-11-26T08:00:00.000Z',
  closedAt: '2026-11-26T15:00:00.000Z',
  outcome: 'exercise',
  activeParticipantCount: 0,
};

function makeAuthStore(capabilities: readonly string[]) {
  const me: Me = {
    user: {
      userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      displayName: 'Commander Dana',
      phone: '+972500000001',
      status: 'active',
      globalRoles: ['incident-commander'],
      qualifications: [],
      trustLevel: 'trained',
      version: 1,
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
    },
    capabilities: capabilities.map((capability) => ({ capability, scope: 'all' })),
    capabilitiesVersion: '1',
  };
  const sessionUser = { accessToken: 'tok', expired: false };
  const oidc: Parameters<typeof createAuthStore>[0]['oidc'] = {
    getUser: () => Promise.resolve(sessionUser),
    signinRedirect: () => Promise.resolve(),
    signinRedirectCallback: () => Promise.resolve(sessionUser),
    signinSilent: () => Promise.resolve(sessionUser),
    signoutRedirect: () => Promise.resolve(),
    removeUser: () => Promise.resolve(),
    onUserLoaded: () => () => undefined,
    onUserUnloaded: () => () => undefined,
    onSilentRenewError: () => () => undefined,
  };
  const store = createAuthStore({
    oidc,
    identityClient: { getMe: () => Promise.resolve(me) } as never,
    clock: createManualClock(),
  });
  return { store, start: () => store.start() };
}

function makeOperationsClient(overrides: Partial<OperationsApiClient> = {}): OperationsApiClient {
  return {
    listIncidents: vi.fn((query?: { state?: string }) => {
      const all = [INC_OPEN, INC_CLOSED];
      const filtered = query?.state ? all.filter((i) => i.incident.state === query.state) : all;
      return Promise.resolve({ items: filtered });
    }),
    getCatalogs: vi.fn(() =>
      Promise.resolve({
        incidentTypes: ['adult', 'child', 'elderly-dementia', 'other'],
        sensitivityLevels: ['standard', 'sensitive'],
        referencePointTypes: ['ipp', 'pls', 'lkp', 'family-report', 'verified-finding', 'other'],
        referencePointConfidences: ['low', 'medium', 'high'],
        subjectOutcomes: ['found-alive', 'found-deceased', 'other'],
        incidentOutcomes: [
          'found-alive',
          'found-deceased',
          'stopped-without-finding',
          'false-alarm',
          'exercise',
          'other',
        ],
        logEntryTypes: ['incident-opened', 'manual-entry', 'correction'],
        searchArea: { defaultRadiusM: 1000, minRadiusM: 50, maxRadiusM: 50000 },
      }),
    ),
    openIncident: vi.fn((body) => {
      const created: IncidentSummary = {
        incidentId: '33333333-3333-4333-8333-333333333333',
        name: body.name,
        mode: 'exercise',
        state: 'open',
        type: body.type ?? 'other',
        sensitivity: body.sensitivity ?? 'standard',
        primaryReferencePoint: body.primaryReferencePoint,
        searchArea: {
          type: 'Point',
          coordinates: [body.primaryReferencePoint.lon, body.primaryReferencePoint.lat],
        },
        searchAreaShape: { type: 'circle', radiusM: 1000 },
        version: 1,
      };
      return Promise.resolve(created);
    }),
    ...overrides,
  } as unknown as OperationsApiClient;
}

async function renderIncidentList(
  options: {
    lang?: 'en' | 'he';
    capabilities?: readonly string[];
    operations?: OperationsApiClient;
    clock?: ManualClock;
  } = {},
) {
  const lang = options.lang ?? 'en';
  const clock = options.clock ?? createManualClock();
  const operations = options.operations ?? makeOperationsClient();
  const { store, start } = makeAuthStore(
    options.capabilities ?? ['c2.view', 'incidents.view', 'incidents.create'],
  );
  await start();

  const view = renderWithLocale(
    <AuthProvider authStore={store}>
      <CommandsProvider operations={operations} clock={clock}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route
              path="/"
              element={
                <IncidentListScreen
                  renderMapPicker={({ onPick }) => (
                    <button
                      type="button"
                      onClick={() => {
                        onPick({ lat: 32.12345, lon: 34.98765 });
                      }}
                    >
                      pick-map-point
                    </button>
                  )}
                />
              }
            />
            <Route path="/incidents/:incidentId" element={<h1>opened-incident-view</h1>} />
          </Routes>
        </MemoryRouter>
      </CommandsProvider>
    </AuthProvider>,
    { lang },
  );

  return { ...view, operations, clock };
}

describe('IncidentListScreen (S5-14, FR-201, FR-216, FR-217)', () => {
  test('lists open and closed incidents, filters by Open/Closed, and navigates on selection (AC 1, FR-216 AC 1-2)', async () => {
    const user = userEvent.setup();
    await renderIncidentList();

    expect(await screen.findByRole('link', { name: 'Galilee Ridge Exercise' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Negev Trail Drill' })).toBeInTheDocument();
    expect(screen.getByText('Demobilizing')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    // FR-217 AC 2: incident list does not show the EXERCISE banner
    expect(screen.queryByRole('note')).not.toBeInTheDocument();

    // Filter by Open: closed incident disappears
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Negev Trail Drill' })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: 'Galilee Ridge Exercise' })).toBeInTheDocument();

    // Selecting an incident opens its view (FR-216 AC 2)
    await user.click(screen.getByRole('link', { name: 'Galilee Ridge Exercise' }));
    expect(
      await screen.findByRole('heading', { name: 'opened-incident-view' }),
    ).toBeInTheDocument();
  });

  test('refreshes the incident list live on the polling interval (FR-216)', async () => {
    const clock = createManualClock();
    const listIncidents = vi
      .fn()
      .mockResolvedValueOnce({ items: [INC_OPEN] })
      .mockResolvedValueOnce({ items: [INC_OPEN, INC_CLOSED] });
    const operations = makeOperationsClient({ listIncidents });

    await renderIncidentList({ operations, clock });
    expect(await screen.findByRole('link', { name: 'Galilee Ridge Exercise' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Negev Trail Drill' })).not.toBeInTheDocument();

    await act(async () => {
      clock.advance(INCIDENT_LIST_POLL_MS);
      await Promise.resolve();
    });

    expect(await screen.findByRole('link', { name: 'Negev Trail Drill' })).toBeInTheDocument();
  });

  test('gates "New incident" by incidents.create capability', async () => {
    await renderIncidentList({ capabilities: ['c2.view', 'incidents.view'] });
    expect(await screen.findByRole('link', { name: 'Galilee Ridge Exercise' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New incident' })).not.toBeInTheDocument();
  });

  test('opens a new incident with name + map click and shows field errors from validation and reason codes (AC 2, FR-201 AC 2)', async () => {
    const user = userEvent.setup();
    const openIncident = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError(422, {
          type: 'https://sar.local/errors/incident.mode-not-allowed',
          status: 422,
          reasonCode: 'incident.mode-not-allowed',
        }),
      )
      .mockResolvedValueOnce({
        incidentId: '33333333-3333-4333-8333-333333333333',
        name: 'Carmel Missing Child',
        mode: 'exercise',
        state: 'open',
        primaryReferencePoint: { lat: 32.12345, lon: 34.98765 },
        searchArea: { type: 'Point', coordinates: [34.98765, 32.12345] },
        searchAreaShape: { type: 'circle', radiusM: 1000 },
        version: 1,
      });
    const operations = makeOperationsClient({ openIncident });

    await renderIncidentList({ operations });
    await user.click(await screen.findByRole('button', { name: 'New incident' }));

    const formRegion = screen.getByRole('dialog', { name: 'Open new incident' });
    // Submitting empty form shows both field errors (FR-201 AC 2)
    await user.click(within(formRegion).getByRole('button', { name: 'Open incident' }));
    expect(within(formRegion).getByText('Incident name is required.')).toBeInTheDocument();
    expect(
      within(formRegion).getByText(
        'Select a valid reference point location on the map or enter coordinates.',
      ),
    ).toBeInTheDocument();
    expect(openIncident).not.toHaveBeenCalled();

    // Fill name and click map point -> server rejects with reason code
    await user.type(within(formRegion).getByLabelText('Incident name'), 'Carmel Missing Child');
    await user.click(within(formRegion).getByRole('button', { name: 'pick-map-point' }));
    await user.click(within(formRegion).getByRole('button', { name: 'Open incident' }));
    expect(
      await within(formRegion).findByText(
        'This incident mode is not allowed in the current configuration',
      ),
    ).toBeInTheDocument();

    // Retry succeeds and navigates to the new incident
    await user.click(within(formRegion).getByRole('button', { name: 'Open incident' }));
    expect(
      await screen.findByRole('heading', { name: 'opened-incident-view' }),
    ).toBeInTheDocument();
  });

  test('renders in Hebrew/RTL as well as English/LTR (AC 4)', async () => {
    const user = userEvent.setup();
    await renderIncidentList({ lang: 'he' });

    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(document.documentElement).toHaveAttribute('lang', 'he');
    expect(await screen.findByRole('heading', { name: 'אירועים' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'פתוחים' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'אירוע חדש' }));
    expect(screen.getByRole('heading', { name: 'פתיחת אירוע חדש' })).toBeInTheDocument();
  });
});
