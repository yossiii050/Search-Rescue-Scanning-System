import { render } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import type { ReactElement } from 'react';
import { AppRoutes, createI18n } from '../features/app-shell';
import { IncidentStoreProvider, type Participant } from '../features/incident-state';
import { recordMissingKey } from './missing-keys';
import { NowProvider } from '../shared/lib/use-now';
import { createUiStore, UiStateProvider } from '../shared/ui-state/ui-state';
import { createStaticIncidentStore, type StaticIncident } from './static-incident-store';

/**
 * Render the app routes at `route` with the given language (conventions §9 rule 3). The open incident
 * is `abc`, an exercise by default; `incident` selects another mode or a state without a known mode.
 */
export function renderApp(
  options: {
    lang?: string;
    route?: string;
    incident?: StaticIncident;
    incidentId?: string;
    participants?: readonly Participant[];
  } = {},
) {
  const i18n = createI18n({
    stored: options.lang ?? 'en',
    preferred: [],
    onMissingKey: recordMissingKey,
  });
  return {
    i18n,
    ...render(
      <I18nextProvider i18n={i18n}>
        <IncidentStoreProvider
          incidentStore={createStaticIncidentStore(
            options.incident ?? 'exercise',
            options.incidentId ?? 'abc',
            options.participants ?? [],
          )}
        >
          <UiStateProvider uiStore={createUiStore()}>
            <NowProvider>
              <MemoryRouter initialEntries={[options.route ?? '/']}>
                <AppRoutes />
              </MemoryRouter>
            </NowProvider>
          </UiStateProvider>
        </IncidentStoreProvider>
      </I18nextProvider>,
    ),
  };
}

/** Render any element in a language, for component tests. */
export function renderWithLocale(ui: ReactElement, options: { lang?: string } = {}) {
  const i18n = createI18n({
    stored: options.lang ?? 'en',
    preferred: [],
    onMissingKey: recordMissingKey,
  });
  return { i18n, ...render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>) };
}
