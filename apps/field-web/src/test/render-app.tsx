import { render } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { AppRoutes } from '../app/app-routes';
import { createFieldI18n } from '../app/i18n';
import { recordMissingKey } from './missing-keys';

/** Render the app routes at `route` in a language; a text missing in it fails the test (setup.ts). */
export function renderApp(options: { lang?: string; route?: string } = {}) {
  const i18n = createFieldI18n({ stored: options.lang ?? 'he', onMissingKey: recordMissingKey });
  return {
    i18n,
    ...render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[options.route ?? '/']}>
          <AppRoutes />
        </MemoryRouter>
      </I18nextProvider>,
    ),
  };
}
