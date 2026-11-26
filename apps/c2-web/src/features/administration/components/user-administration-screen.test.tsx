import { ApiError, type SarApiClient } from '@sar/api-client';
import type { Me, QualificationCatalog, User, UserPage } from '@sar/contracts';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import meExample from '../../../../../../contracts/examples/identity.Me.example.json';
import catalogExample from '../../../../../../contracts/examples/identity.QualificationCatalog.example.json';
import userPageExample from '../../../../../../contracts/examples/identity.UserPage.example.json';
import { systemClock } from '../../../shared/lib/clock';
import { renderWithLocale } from '../../../test/render-with-locale';
import { AuthProvider, createAuthStore } from '../../auth';
import { AdministrationProvider } from './administration-context';
import { UserAdministrationScreen } from './user-administration-screen';

const samplePage = userPageExample as unknown as UserPage;
const sampleUser = samplePage.items[0] as User;
const sampleCatalog = catalogExample as unknown as QualificationCatalog;
const baseMe = meExample as unknown as Me;

function createAdminAuthStore(capabilities: string[]) {
  const store = createAuthStore({
    oidc: {
      getUser: vi.fn(() => Promise.resolve(null)),
      signinRedirect: vi.fn(() => Promise.resolve()),
      signinRedirectCallback: vi.fn(() => Promise.reject(new Error('unused'))),
      signinSilent: vi.fn(() => Promise.resolve(null)),
      signoutRedirect: vi.fn(() => Promise.resolve()),
      removeUser: vi.fn(() => Promise.resolve()),
      onUserLoaded: () => () => undefined,
      onUserUnloaded: () => () => undefined,
      onSilentRenewError: () => () => undefined,
    },
    identityClient: { getMe: vi.fn(() => Promise.resolve(baseMe)) },
    clock: systemClock,
  });
  store.setState({
    status: 'authenticated',
    accessToken: 'tok',
    me: {
      ...baseMe,
      capabilities: capabilities.map((capability) => ({ capability, scope: 'all' })),
      capabilitiesVersion: 'admin-test',
    },
    revokedReason: null,
    callbackError: false,
  });
  return store;
}

function createFakeIdentityClient(overrides: Partial<SarApiClient['identity']> = {}) {
  const client: SarApiClient['identity'] = {
    getMe: vi.fn(() => Promise.resolve(baseMe)),
    searchUsers: vi.fn(() => Promise.resolve(samplePage)),
    getUser: vi.fn(() => Promise.resolve(sampleUser)),
    replaceUserRoles: vi.fn((_id, body) =>
      Promise.resolve({ ...sampleUser, globalRoles: body.roles, version: sampleUser.version + 1 }),
    ),
    replaceUserQualifications: vi.fn((_id, body) =>
      Promise.resolve({
        ...sampleUser,
        qualifications: body.codes.map((code: string) => ({
          code,
          sensitive: code === 'firearm-licence',
        })),
        version: sampleUser.version + 1,
      }),
    ),
    blockUser: vi.fn(() =>
      Promise.resolve({ ...sampleUser, status: 'blocked', version: sampleUser.version + 1 }),
    ),
    unblockUser: vi.fn(() =>
      Promise.resolve({ ...sampleUser, status: 'active', version: sampleUser.version + 1 }),
    ),
    resetUserCredentials: vi.fn(() => Promise.resolve()),
    getQualificationCatalog: vi.fn(() => Promise.resolve(sampleCatalog)),
    addQualificationTag: vi.fn(() => Promise.resolve(sampleCatalog)),
    listAuditEntries: vi.fn(() => Promise.resolve({ items: [] })),
    listSecurityEvents: vi.fn(() => Promise.resolve({ items: [] })),
    ...overrides,
  };
  return client;
}

function renderScreen(options: {
  capabilities: string[];
  client?: SarApiClient['identity'];
  lang?: 'en' | 'he';
}) {
  const authStore = createAdminAuthStore(options.capabilities);
  const client = options.client ?? createFakeIdentityClient();
  renderWithLocale(
    <AuthProvider authStore={authStore}>
      <AdministrationProvider identityClient={client}>
        <UserAdministrationScreen />
      </AdministrationProvider>
    </AuthProvider>,
    { lang: options.lang ?? 'en' },
  );
  return { client, authStore };
}

const ALL_ADMIN_CAPS = [
  'c2.view',
  'users.view',
  'users.roles.manage',
  'users.qualifications.manage',
  'users.block',
  'users.credentials.reset',
];

describe('UserAdministrationScreen (S4-14, FR-108, FR-110, FR-113, FR-114, FR-117)', () => {
  it('searches users by name/phone and shows status, roles, sensitive qualifications, and "—" incident (AC 1, AC 5)', async () => {
    const user = userEvent.setup();
    const { client } = renderScreen({ capabilities: ALL_ADMIN_CAPS });

    const row = await screen.findByRole('button', { name: /Dana Levi/ });
    await user.click(row);

    expect(screen.getAllByText('+972501234567')).toHaveLength(2);
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('Sensitive')).toBeInTheDocument();

    const searchInput = screen.getByRole('searchbox', { name: 'Search users' });
    await user.type(searchInput, '0501234');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    expect(client.searchUsers).toHaveBeenLastCalledWith({ query: '0501234' });
  });

  it('hides administrative mutation sections when user lacks their capabilities (AC 2)', async () => {
    const user = userEvent.setup();
    renderScreen({ capabilities: ['c2.view', 'users.view'] });

    await user.click(await screen.findByRole('button', { name: /Dana Levi/ }));

    expect(screen.queryByRole('button', { name: 'Save roles' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save qualifications' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Block user' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset credentials' })).not.toBeInTheDocument();
  });

  it('asks for confirmation naming the user before blocking and resetting credentials (AC 3)', async () => {
    const user = userEvent.setup();
    const { client } = renderScreen({ capabilities: ALL_ADMIN_CAPS });

    await user.click(await screen.findByRole('button', { name: /Dana Levi/ }));

    // Block with confirmation naming the user
    await user.click(screen.getByRole('button', { name: 'Block user' }));
    const blockDialog = screen.getByRole('dialog');
    expect(blockDialog).toHaveTextContent('Dana Levi');
    expect(client.blockUser).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Confirm block' }));
    await waitFor(() =>
      expect(client.blockUser).toHaveBeenCalledWith(sampleUser.userId, {
        expectedVersion: sampleUser.version,
      }),
    );

    // Unblock restores active status
    await user.click(await screen.findByRole('button', { name: 'Unblock user' }));
    await waitFor(() => expect(client.unblockUser).toHaveBeenCalledTimes(1));

    // Credential reset with confirmation naming the user
    await user.type(screen.getByLabelText('Temporary password'), 'NewTempPass99!');
    await user.click(screen.getByRole('button', { name: 'Reset credentials' }));
    const resetDialog = screen.getByRole('dialog');
    expect(resetDialog).toHaveTextContent('Dana Levi');
    expect(client.resetUserCredentials).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Confirm reset' }));
    await waitFor(() =>
      expect(client.resetUserCredentials).toHaveBeenCalledWith(sampleUser.userId, {
        temporaryPassword: 'NewTempPass99!',
        expectedVersion: sampleUser.version + 1,
      }),
    );
  });

  it.each([
    ['en', 'ltr', 'Cannot remove the last System Administrator', 'Save roles'],
    ['he', 'rtl', 'לא ניתן להסיר את מנהל המערכת האחרון', 'שמירת תפקידים'],
  ] as const)(
    'shows localized last-administrator rejection from reasonCode in %s / %s (AC 4, ADR-0017)',
    async (lang, expectedDir, expectedMessage, saveLabel) => {
      const user = userEvent.setup();
      const client = createFakeIdentityClient({
        replaceUserRoles: vi.fn(() =>
          Promise.reject(
            new ApiError(409, {
              type: 'about:blank',
              status: 409,
              reasonCode: 'roles.last-admin',
            }),
          ),
        ),
      });
      renderScreen({ capabilities: ALL_ADMIN_CAPS, client, lang });

      expect(document.documentElement.dir).toBe(expectedDir);
      await user.click(await screen.findByRole('button', { name: /Dana Levi/ }));
      await user.click(screen.getByRole('button', { name: saveLabel }));

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(expectedMessage);
    },
  );

  it('shows conflict notice and reloads user on 409 concurrency conflict (ADR-0015)', async () => {
    const user = userEvent.setup();
    const freshUser: User = { ...sampleUser, version: 9 };
    const client = createFakeIdentityClient({
      replaceUserQualifications: vi.fn(() =>
        Promise.reject(
          new ApiError(409, {
            type: 'about:blank',
            status: 409,
            reasonCode: 'concurrency.version-conflict',
          }),
        ),
      ),
      getUser: vi.fn(() => Promise.resolve(freshUser)),
    });
    renderScreen({ capabilities: ALL_ADMIN_CAPS, client });

    await user.click(await screen.findByRole('button', { name: /Dana Levi/ }));
    await user.click(screen.getByRole('button', { name: 'Save qualifications' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Changed by someone else in the meantime');

    await user.click(screen.getByRole('button', { name: 'Reload user' }));
    await waitFor(() => expect(client.getUser).toHaveBeenCalledWith(sampleUser.userId));
  });
});
