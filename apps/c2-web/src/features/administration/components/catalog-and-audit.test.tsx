import type { SarApiClient } from '@sar/api-client';
import type { AuditEntry, AuditPage, Me, QualificationCatalog, UserPage } from '@sar/contracts';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import auditEntryExample from '../../../../../../contracts/examples/identity.AuditEntry.example.json';
import auditPageExample from '../../../../../../contracts/examples/identity.AuditPage.example.json';
import meExample from '../../../../../../contracts/examples/identity.Me.example.json';
import catalogExample from '../../../../../../contracts/examples/identity.QualificationCatalog.example.json';
import userPageExample from '../../../../../../contracts/examples/identity.UserPage.example.json';
import { systemClock } from '../../../shared/lib/clock';
import { renderWithLocale } from '../../../test/render-with-locale';
import { AuthProvider, createAuthStore } from '../../auth';
import { AdministrationProvider } from './administration-context';
import { UserAdministrationScreen } from './user-administration-screen';

const samplePage = userPageExample as unknown as UserPage;
const sampleCatalog = catalogExample as unknown as QualificationCatalog;
const sampleAuditEntry = auditEntryExample as unknown as AuditEntry;
const sampleAuditPage = auditPageExample as unknown as AuditPage;
const baseMe = meExample as unknown as Me;

const FULL_CAPS = [
  'c2.view',
  'users.view',
  'users.roles.manage',
  'users.qualifications.manage',
  'qualifications.catalog.manage',
  'audit.view',
];

function renderAdmin(options: {
  capabilities?: string[];
  client?: SarApiClient['identity'];
  lang?: 'en' | 'he';
}) {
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
      capabilities: (options.capabilities ?? FULL_CAPS).map((capability) => ({
        capability,
        scope: 'all',
      })),
      capabilitiesVersion: 's4-15-test',
    },
    revokedReason: null,
    callbackError: false,
  });

  const client: SarApiClient['identity'] = options.client ?? {
    getMe: vi.fn(() => Promise.resolve(baseMe)),
    searchUsers: vi.fn(() => Promise.resolve(samplePage)),
    getUser: vi.fn(() => Promise.resolve(samplePage.items[0]!)),
    replaceUserRoles: vi.fn(() => Promise.resolve(samplePage.items[0]!)),
    replaceUserQualifications: vi.fn(() => Promise.resolve(samplePage.items[0]!)),
    blockUser: vi.fn(() => Promise.resolve(samplePage.items[0]!)),
    unblockUser: vi.fn(() => Promise.resolve(samplePage.items[0]!)),
    resetUserCredentials: vi.fn(() => Promise.resolve()),
    getQualificationCatalog: vi.fn(() => Promise.resolve(sampleCatalog)),
    addQualificationTag: vi.fn((body) =>
      Promise.resolve({
        tags: [...sampleCatalog.tags, { code: body.code, sensitive: body.sensitive }],
        version: sampleCatalog.version + 1,
      }),
    ),
    listAuditEntries: vi.fn(() =>
      Promise.resolve({
        items: [
          sampleAuditEntry,
          ...sampleAuditPage.items.map((item, index) => ({
            ...item,
            entryId: `${item.entryId}-page-${index}`,
          })),
        ],
      }),
    ),
    listSecurityEvents: vi.fn(() => Promise.resolve({ items: [] })),
  };

  renderWithLocale(
    <AuthProvider authStore={store}>
      <AdministrationProvider identityClient={client}>
        <UserAdministrationScreen />
      </AdministrationProvider>
    </AuthProvider>,
    { lang: options.lang ?? 'en' },
  );
  return { client };
}

describe('Qualification catalog & audit trail (S4-15, FR-109 AC 2, FR-115)', () => {
  it('adds a new tag in the catalog and shows it in the assignment picker without reload (AC 1, FR-109 AC 2)', async () => {
    const user = userEvent.setup();
    const { client } = renderAdmin({});

    await user.click(screen.getByRole('tab', { name: 'Qualification catalog' }));
    await user.type(screen.getByLabelText('Tag code (kebab-case)'), 'mountain-rescue');
    await user.click(screen.getByLabelText('Sensitive qualification (restricted visibility)'));
    await user.click(screen.getByRole('button', { name: 'Add tag' }));

    await waitFor(() =>
      expect(client.addQualificationTag).toHaveBeenCalledWith({
        code: 'mountain-rescue',
        sensitive: true,
      }),
    );

    // Switch back to Users tab without reloading: the new tag is immediately in the picker.
    await user.click(screen.getByRole('tab', { name: 'Users' }));
    await user.click(await screen.findByRole('button', { name: /Dana Levi/ }));
    expect(screen.getByRole('checkbox', { name: /mountain-rescue/ })).toBeInTheDocument();
  });

  it('displays actor, target, time, old and new values in the audit trail and applies filters (AC 2, FR-115)', async () => {
    const user = userEvent.setup();
    const { client } = renderAdmin({});

    await user.click(screen.getByRole('tab', { name: 'Audit trail' }));

    expect(await screen.findByText('Roles changed')).toBeInTheDocument();
    expect(screen.getByText('Initial administrator seeded')).toBeInTheDocument();
    expect(screen.getByText(sampleAuditEntry.actor)).toBeInTheDocument();
    expect(screen.getByText(sampleAuditEntry.targetUserId!)).toBeInTheDocument();
    expect(screen.getByText('{"globalRoles":[]}')).toBeInTheDocument();
    expect(screen.getByText('{"globalRoles":["c2-operator"]}')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Actor'), 'system');
    await user.type(screen.getByLabelText('Target user'), sampleAuditEntry.targetUserId!);
    await user.type(screen.getByLabelText('From (UTC)'), '2026-11-26T00:00:00Z');
    await user.type(screen.getByLabelText('To (UTC)'), '2026-11-26T23:59:59Z');
    await user.click(screen.getByRole('button', { name: 'Filter' }));

    expect(client.listAuditEntries).toHaveBeenLastCalledWith({
      actorId: 'system',
      targetId: sampleAuditEntry.targetUserId,
      from: '2026-11-26T00:00:00Z',
      to: '2026-11-26T23:59:59Z',
    });
  });

  it.each([
    ['en', 'ltr', 'Qualification catalog', 'Audit trail', 'Roles changed'],
    ['he', 'rtl', 'קטלוג הכשרות', 'יומן ביקורת', 'שינוי תפקידים'],
  ] as const)(
    'renders catalog and audit trail in %s / %s (AC 3)',
    async (lang, expectedDir, catalogTab, auditTab, expectedAction) => {
      const user = userEvent.setup();
      renderAdmin({ lang });

      expect(document.documentElement.dir).toBe(expectedDir);
      await user.click(screen.getByRole('tab', { name: catalogTab }));
      expect(screen.getByRole('heading', { name: catalogTab })).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: auditTab }));
      expect(screen.getByRole('heading', { name: auditTab })).toBeInTheDocument();
      expect(await screen.findByText(expectedAction)).toBeInTheDocument();
    },
  );
});
