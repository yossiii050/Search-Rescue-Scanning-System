import { createApiClient, createCoverageClient } from '@sar/api-client';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { BrowserRouter } from 'react-router';
import { AdministrationProvider } from './features/administration';
import { AppRoutes, createI18n, FeedHealthProvider } from './features/app-shell';
import {
  AuthProvider,
  createAuthStore,
  createDisabledAuthStore,
  createOidcSessionClient,
  hasC2Access,
} from './features/auth';
import {
  createIncidentStore,
  createRawTracksStore,
  IncidentStoreProvider,
  RawTracksProvider,
} from './features/incident-state';
import { createFeed } from './features/live-feed';
import { systemClock, type Clock } from './shared/lib/clock';
import { readConfig } from './shared/lib/config';
import { NowProvider } from './shared/lib/use-now';
import { createUiStore, UiStateProvider } from './shared/ui-state/ui-state';
import './shared/styles/global.css';

const config = readConfig(); // fail at startup, with a clear message, when the configuration is invalid

function incidentIdFromLocation(fallback: string | undefined): string {
  const match = /^\/incidents\/([^/]+)/.exec(window.location.pathname);
  return match?.[1] ? decodeURIComponent(match[1]) : (fallback ?? '');
}

const devAccessToken = config.feed.kind === 'live' ? config.feed.devAccessToken : undefined;
const stopFeedRef: { current: (() => void) | undefined } = { current: undefined };

const authStore: ReturnType<typeof createAuthStore> =
  config.auth.kind === 'oidc' && config.feed.kind === 'live'
    ? createAuthStore({
        oidc: createOidcSessionClient({
          authority: config.auth.authority,
          clientId: config.auth.clientId,
          redirectUri: config.auth.redirectUri,
          postLogoutRedirectUri: config.auth.postLogoutRedirectUri,
        }),
        identityClient: createApiClient({
          baseUrl: config.feed.apiBaseUrl,
          getAccessToken: (): string | undefined => authStore.getAccessToken(),
        }).identity,
        clock: systemClock,
        idleTimeoutMs: config.auth.idleTimeoutMs,
        pollIntervalMs: config.auth.pollIntervalMs,
        onSessionEnded: () => stopFeedRef.current?.(),
      })
    : createDisabledAuthStore();

const getAccessToken =
  config.auth.kind === 'oidc'
    ? () => authStore.getAccessToken()
    : devAccessToken !== undefined
      ? () => devAccessToken
      : undefined;

const identityClient =
  config.feed.kind === 'live'
    ? createApiClient({
        baseUrl: config.feed.apiBaseUrl,
        ...(getAccessToken !== undefined ? { getAccessToken } : {}),
      }).identity
    : undefined;

// Composition root (conventions §2 rule 8): the feed is created once, from configuration; the
// incident state receives it as a `LiveIncidentFeed` and knows nothing else about it.
const feed =
  config.feed.kind === 'mock'
    ? createFeed({
        kind: 'mock',
        fixture: config.feed.fixtureUrl,
        clock: systemClock,
      })
    : createFeed({
        kind: 'live',
        incidentId: incidentIdFromLocation(config.feed.incidentId),
        apiBaseUrl: config.feed.apiBaseUrl,
        hubUrl: config.feed.hubUrl,
        clock: systemClock,
        ...(getAccessToken !== undefined ? { getAccessToken } : {}),
        ...(config.auth.kind === 'oidc'
          ? {
              onSessionRevoked: () => {
                void authStore.handleSessionRevoked('session.revoked');
              },
            }
          : {}),
      });

const rawTracksClient =
  config.feed.kind === 'live'
    ? createCoverageClient({
        baseUrl: config.feed.apiBaseUrl,
        ...(getAccessToken !== undefined ? { getAccessToken } : {}),
      })
    : undefined;

// Server-time clock for displayed elapsed durations ("time since last update", ICD-002 §2.1, D3).
const serverClock: Clock = {
  now: () => systemClock.now() + (feed.getHealth?.().serverClockOffsetMs ?? 0),
  setTimeout: systemClock.setTimeout,
  ...(systemClock.random ? { random: systemClock.random } : {}),
};

const incidentStore = createIncidentStore(feed);
const rawTracksStore = createRawTracksStore({ client: rawTracksClient, clock: systemClock });
const uiStore = createUiStore();

let feedStarted = false;
stopFeedRef.current = () => {
  if (feedStarted) {
    feedStarted = false;
    incidentStore.stop();
  }
};

if (config.auth.kind === 'oidc') {
  authStore.subscribe((state) => {
    const canView = state.status === 'authenticated' && hasC2Access(state.me);
    if (canView && !feedStarted) {
      feedStarted = true;
      incidentStore.start();
    } else if (!canView && feedStarted) {
      stopFeedRef.current?.();
    }
  });
  if (window.location.pathname !== '/auth/callback') {
    void authStore.start();
  }
} else {
  feedStarted = true;
  incidentStore.start();
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <I18nextProvider i18n={createI18n()}>
      <AuthProvider authStore={authStore}>
        <AdministrationProvider identityClient={identityClient}>
          <FeedHealthProvider feed={feed}>
            <IncidentStoreProvider incidentStore={incidentStore}>
              <RawTracksProvider rawTracksStore={rawTracksStore}>
                <UiStateProvider uiStore={uiStore}>
                  <NowProvider clock={serverClock}>
                    <BrowserRouter>
                      <AppRoutes />
                    </BrowserRouter>
                  </NowProvider>
                </UiStateProvider>
              </RawTracksProvider>
            </IncidentStoreProvider>
          </FeedHealthProvider>
        </AdministrationProvider>
      </AuthProvider>
    </I18nextProvider>
  </StrictMode>,
);
