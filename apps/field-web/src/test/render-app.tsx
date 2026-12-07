import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { AppRoutes } from '../app/app-routes';
import { createFieldI18n } from '../app/i18n';
import type { FieldCore } from '../core';
import { CoreProvider } from '../core/react';
import { recordMissingKey } from './missing-keys';

/**
 * Render the app routes at `route` in a language; a text missing in it fails the test (setup.ts).
 * `core` gives the tree its own core (a fresh loopback per test) instead of the app singleton.
 * A `route` object carries router state (e.g. the readiness intent).
 */
export function renderApp(
  options: {
    lang?: string;
    route?: string | { pathname: string; state?: unknown };
    core?: FieldCore;
  } = {},
) {
  const i18n = createFieldI18n({ stored: options.lang ?? 'he', onMissingKey: recordMissingKey });
  const routes = options.core ? (
    <CoreProvider core={options.core}>
      <AppRoutes />
    </CoreProvider>
  ) : (
    <AppRoutes />
  );
  return {
    i18n,
    ...render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[options.route ?? '/']}>{routes}</MemoryRouter>
      </I18nextProvider>,
    ),
  };
}

/** Render one piece of UI (no router) with the i18n and core providers: for module-level tests. */
export function renderWithProviders(node: ReactNode, options: { lang?: string; core: FieldCore }) {
  const i18n = createFieldI18n({ stored: options.lang ?? 'he', onMissingKey: recordMissingKey });
  return {
    i18n,
    ...render(
      <I18nextProvider i18n={i18n}>
        <CoreProvider core={options.core}>{node}</CoreProvider>
      </I18nextProvider>,
    ),
  };
}
