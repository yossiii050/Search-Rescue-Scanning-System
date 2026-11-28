import type { Me } from '@sar/contracts';
import { act, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import meExample from '../../../../../../contracts/examples/identity.Me.example.json';
import { systemClock } from '../../../shared/lib/clock';
import { renderWithLocale } from '../../../test/render-with-locale';
import { AuthProvider } from './auth-context';
import { AuthGate } from './auth-gate';
import { RequireCapability } from './require-capability';
import { createAuthStore, type AuthStore } from '../model/auth-store';
import type { OidcSessionClient } from '../model/oidc-client';

const operatorMe = meExample as unknown as Me;
const casualMe: Me = {
  ...operatorMe,
  user: { ...operatorMe.user, displayName: 'Noa Casual', globalRoles: [] },
  capabilities: [],
  capabilitiesVersion: 'casual',
};

function makeStore(initial: {
  status: 'unauthenticated' | 'authenticated' | 'revoked';
  me?: Me | null;
  revokedReason?: 'session.revoked' | 'idle-timeout' | null;
}) {
  const signinRedirect = vi.fn(() => Promise.resolve());
  const signoutRedirect = vi.fn(() => Promise.resolve());
  const oidc: OidcSessionClient = {
    getUser: vi.fn(() => Promise.resolve(null)),
    signinRedirect,
    signinRedirectCallback: vi.fn(() => Promise.reject(new Error('unused'))),
    signinSilent: vi.fn(() => Promise.resolve(null)),
    signoutRedirect,
    removeUser: vi.fn(() => Promise.resolve()),
    onUserLoaded: () => () => undefined,
    onUserUnloaded: () => () => undefined,
    onSilentRenewError: () => () => undefined,
  };
  const store = createAuthStore({
    oidc,
    identityClient: { getMe: vi.fn(() => Promise.resolve(operatorMe)) },
    clock: systemClock,
  });
  store.setState({
    status: initial.status,
    accessToken: initial.status === 'authenticated' ? 'tok' : undefined,
    me: initial.me ?? null,
    revokedReason: initial.revokedReason ?? null,
    callbackError: false,
  });
  return { store, signinRedirect, signoutRedirect };
}

function renderWithAuth(
  store: AuthStore,
  language: 'en' | 'he',
  initialPath: string,
  ui: React.ReactNode,
) {
  return renderWithLocale(
    <AuthProvider authStore={store}>
      <MemoryRouter initialEntries={[initialPath]}>{ui}</MemoryRouter>
    </AuthProvider>,
    { lang: language },
  );
}

describe('AuthGate & RequireCapability (S4-13 AC 1–3, AC 5)', () => {
  it('lets a System Administrator (users.view, no c2.view) through to the administration', () => {
    const adminMe: Me = {
      ...casualMe,
      capabilities: [{ capability: 'users.view', scope: 'all' }],
      capabilitiesVersion: 'admin',
    };
    const { store } = makeStore({ status: 'authenticated', me: adminMe });
    renderWithAuth(
      store,
      'en',
      '/admin/users',
      <AuthGate>
        <div>Administration</div>
      </AuthGate>,
    );

    expect(screen.getByText('Administration')).toBeInTheDocument();
  });

  it('redirects every route to login when unauthenticated (FR-102 AC 4, AC 1)', () => {
    const { store, signinRedirect } = makeStore({ status: 'unauthenticated' });
    renderWithAuth(
      store,
      'en',
      '/incidents/inc-42',
      <AuthGate>
        <div>Secret C2 Map</div>
      </AuthGate>,
    );

    expect(screen.queryByText('Secret C2 Map')).not.toBeInTheDocument();
    expect(signinRedirect).toHaveBeenCalledWith('/incidents/inc-42');
  });

  it.each([
    ['en', 'ltr', 'No C2 access'],
    ['he', 'rtl', 'אין הרשאת גישה למערכת השו״ב'],
  ] as const)(
    'shows only the "no C2 access" screen for a Casual user in %s / %s (FR-119 AC 2, AC 2 & AC 5)',
    (lang, expectedDir, expectedHeading) => {
      const { store } = makeStore({ status: 'authenticated', me: casualMe });
      renderWithAuth(
        store,
        lang,
        '/incidents/inc-42',
        <AuthGate>
          <div>Secret C2 Map</div>
        </AuthGate>,
      );

      expect(document.documentElement.dir).toBe(expectedDir);
      expect(screen.queryByText('Secret C2 Map')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: expectedHeading })).toBeInTheDocument();
      expect(screen.getByText('Noa Casual')).toBeInTheDocument();
    },
  );

  it.each([
    ['en', 'ltr', 'Session ended'],
    ['he', 'rtl', 'ההפעלה הסתיימה'],
  ] as const)(
    'shows general revoked notice without details in %s / %s (FR-113 AC 2, AC 5)',
    (lang, expectedDir, expectedHeading) => {
      const { store } = makeStore({
        status: 'revoked',
        revokedReason: 'session.revoked',
      });
      renderWithAuth(
        store,
        lang,
        '/',
        <AuthGate>
          <div>Secret C2 Map</div>
        </AuthGate>,
      );

      expect(document.documentElement.dir).toBe(expectedDir);
      expect(screen.queryByText('Secret C2 Map')).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: expectedHeading })).toBeInTheDocument();
    },
  );

  it('hides or disables actions lacking capability and updates live without reload (FR-105 AC 4, AC 3)', () => {
    const { store } = makeStore({ status: 'authenticated', me: operatorMe });
    renderWithAuth(
      store,
      'en',
      '/',
      <AuthGate>
        <RequireCapability capability="users.roles.manage">
          <button type="button">Manage Roles</button>
        </RequireCapability>
        <RequireCapability capability="users.roles.manage" mode="disable">
          <button type="button">Disabled Action</button>
        </RequireCapability>
      </AuthGate>,
    );

    expect(screen.queryByRole('button', { name: 'Manage Roles' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Disabled Action' })).toBeDisabled();

    // Simulate /v1/me poll returning the newly assigned capability without page reload
    act(() => {
      store.setState({
        me: {
          ...operatorMe,
          capabilities: [
            ...operatorMe.capabilities,
            { capability: 'users.roles.manage', scope: 'all' },
          ],
          capabilitiesVersion: 'v-next',
        },
      });
    });

    expect(screen.getByRole('button', { name: 'Manage Roles' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Disabled Action' })).toBeEnabled();
  });
});
