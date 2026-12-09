import { useState } from 'react';
import type { i18n } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { BrowserRouter } from 'react-router';
import { CoreProvider } from '../core/react';
import { AppRoutes } from './app-routes';
import { createDevFixtureCore } from './dev/dev-fixture-core';

/** Providers of the app: language, then the browser router. `main.tsx` mounts it. */
export function App({ i18n }: { i18n: i18n }) {
  const [devCore] = useState(() => (import.meta.env.DEV ? createDevFixtureCore() : null));
  const routes = devCore ? (
    <CoreProvider core={devCore}>
      <AppRoutes />
    </CoreProvider>
  ) : (
    <AppRoutes />
  );
  return (
    <I18nextProvider i18n={i18n}>
      <BrowserRouter>{routes}</BrowserRouter>
    </I18nextProvider>
  );
}
