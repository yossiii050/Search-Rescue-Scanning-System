import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { BrowserRouter } from 'react-router';
import { AppRoutes, createI18n } from './features/app-shell';
import { createIncidentStore, IncidentStoreProvider } from './features/incident-state';
import { createFeed } from './features/live-feed';
import { systemClock } from './shared/lib/clock';
import { readConfig } from './shared/lib/config';
import { NowProvider } from './shared/lib/use-now';
import { createUiStore, UiStateProvider } from './shared/ui-state/ui-state';
import './shared/styles/global.css';

const config = readConfig(); // fail at startup, with a clear message, when the configuration is invalid

// Composition root (conventions §2 rule 8): the feed is created once, from configuration; the
// incident state receives it as a `LiveIncidentFeed` and knows nothing else about it.
const feed = createFeed({
  kind: config.feed.kind,
  fixture: config.feed.fixtureUrl,
  clock: systemClock,
});
const incidentStore = createIncidentStore(feed);
const uiStore = createUiStore();
incidentStore.start();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <I18nextProvider i18n={createI18n()}>
      <IncidentStoreProvider incidentStore={incidentStore}>
        <UiStateProvider uiStore={uiStore}>
          <NowProvider>
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
          </NowProvider>
        </UiStateProvider>
      </IncidentStoreProvider>
    </I18nextProvider>
  </StrictMode>,
);
