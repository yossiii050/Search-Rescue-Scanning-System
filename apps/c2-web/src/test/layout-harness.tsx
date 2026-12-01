// Development-only page for the browser layout check (`tests/e2e/src/c2-layout.spec.mjs`): the real incident
// screen with the real map, a static incident, and a stub operations client that lists two incidents so the
// incident switcher is shown. Not part of the build (only index.html is). `?lang=he|en`.
import type { OperationsApiClient } from '@sar/api-client';
import type { IncidentListItem } from '@sar/contracts';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { AppRoutes, createI18n } from '../features/app-shell';
import { CommandsProvider } from '../features/commands';
import { IncidentStoreProvider } from '../features/incident-state';
import { NowProvider } from '../shared/lib/use-now';
import '../shared/styles/global.css';
import { createUiStore, UiStateProvider } from '../shared/ui-state/ui-state';
import { createStaticIncidentStore, incidentSummary } from './static-incident-store';

const INC = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const item = (id: string, name: string): IncidentListItem => ({
  incident: { ...incidentSummary(id, 'exercise'), name },
  openedAt: '2026-11-27T08:00:00.000Z',
  activeParticipantCount: 1,
});
const long = new URLSearchParams(globalThis.location.search).has('long');
const NAME = long
  ? 'Exercise Negev 1: a very long incident name that must be cut, never overlap'
  : 'Alpha search';
const operations = {
  getIncident: () =>
    Promise.resolve({
      ...item(INC, NAME),
      openedAt: '2026-11-20T08:00:00.000Z',
    }),
  listIncidents: () => Promise.resolve({ items: [item(INC, NAME), item(OTHER, 'Beta search')] }),
} as unknown as OperationsApiClient;

const lang = new URLSearchParams(globalThis.location.search).get('lang') === 'he' ? 'he' : 'en';
const i18n = createI18n({ stored: lang, preferred: [] });
const uiStore = createUiStore();

const container = document.querySelector('#root');
if (container) {
  createRoot(container).render(
    <I18nextProvider i18n={i18n}>
      <CommandsProvider operations={operations}>
        <IncidentStoreProvider incidentStore={createStaticIncidentStore('exercise', INC)}>
          <UiStateProvider uiStore={uiStore}>
            <NowProvider>
              <MemoryRouter initialEntries={[`/incidents/${INC}`]}>
                <AppRoutes />
              </MemoryRouter>
            </NowProvider>
          </UiStateProvider>
        </IncidentStoreProvider>
      </CommandsProvider>
    </I18nextProvider>,
  );
}
