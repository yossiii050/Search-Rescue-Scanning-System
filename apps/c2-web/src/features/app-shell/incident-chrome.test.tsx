import type { OperationsApiClient } from '@sar/api-client';
import type { IncidentListItem } from '@sar/contracts';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { describe, expect, test, vi } from 'vitest';
import { NowProvider } from '../../shared/lib/use-now';
import { createUiStore, UiStateProvider } from '../../shared/ui-state/ui-state';
import { createStaticAuthStore } from '../../test/static-auth-store';
import { createStaticIncidentStore, incidentSummary } from '../../test/static-incident-store';
import { renderApp } from '../../test/render-with-locale';
import { AuthProvider } from '../auth';
import { CommandsProvider } from '../commands';
import { IncidentStoreProvider } from '../incident-state';
import { AppRoutes } from './app-routes';
import { createI18n } from './i18n';

vi.mock('../map-rendering', () => ({
  MapCanvas: () => <div role="region" aria-label="Map stub" />,
}));

const INC = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const listItem = (id: string, name: string): IncidentListItem => ({
  incident: { ...incidentSummary(id, 'exercise'), name },
  openedAt: '2026-11-27T08:00:00.000Z',
  activeParticipantCount: 1,
});

function renderIncident(lang: 'en' | 'he', capabilities?: readonly string[]) {
  const operations = {
    getIncident: vi.fn(() => new Promise(() => undefined)),
    listIncidents: vi.fn(() =>
      Promise.resolve({ items: [listItem(INC, 'Alpha'), listItem(OTHER, 'Beta')] }),
    ),
  } as unknown as OperationsApiClient;
  const i18n = createI18n({ stored: lang, preferred: [] });
  const tree = (
    <CommandsProvider operations={operations}>
      <IncidentStoreProvider incidentStore={createStaticIncidentStore('exercise', INC)}>
        <UiStateProvider uiStore={createUiStore()}>
          <NowProvider>
            <MemoryRouter initialEntries={[`/incidents/${INC}`]}>
              <AppRoutes />
            </MemoryRouter>
          </NowProvider>
        </UiStateProvider>
      </IncidentStoreProvider>
    </CommandsProvider>
  );
  return render(
    <I18nextProvider i18n={i18n}>
      {capabilities ? (
        <AuthProvider authStore={createStaticAuthStore(capabilities)}>{tree}</AuthProvider>
      ) : (
        tree
      )}
    </I18nextProvider>,
  );
}

describe.each(['en', 'he'] as const)('chrome of the incident screen in %s', (lang) => {
  test('with several incidents the name is shown once, as the selected option; the id is only a tooltip', async () => {
    renderIncident(lang);
    const switcher = await screen.findByRole('combobox', {
      name: lang === 'he' ? /החלפת אירוע|אירוע/ : 'Switch incident',
    });
    expect(switcher).toBeVisible();
    expect(switcher).toHaveDisplayValue(/Alpha/);
    // The heading is kept for assistive technology but visually hidden: no second visible name.
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass(/visuallyHidden/);
    expect(switcher).toHaveAttribute('title', INC);
    expect(screen.queryByText(INC)).not.toBeInTheDocument();
  });

  test('with one incident the name is the title (visible once) and no switcher is offered', () => {
    renderApp({ route: '/incidents/abc', lang });
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Test incident');
    expect(heading).not.toHaveClass(/visuallyHidden/);
    expect(heading).toHaveAttribute('title', 'abc');
    expect(screen.queryByRole('combobox', { name: /Switch incident|אירוע/ })).toBeNull();
    expect(screen.queryByText('abc')).not.toBeInTheDocument();
  });

  test('there is no app header on the incident screen; stream health sits in the strip', async () => {
    renderIncident(lang);
    expect(screen.queryByRole('banner')).not.toBeInTheDocument();
    expect(
      await screen.findByRole('group', {
        name: lang === 'he' ? 'מצב חיבור' : 'Connection status',
      }),
    ).toBeVisible();
    expect(screen.getByRole('note')).toBeVisible();
  });

  test('language, account and back-to-list are in the bottom group of the rail', async () => {
    const user = userEvent.setup();
    renderIncident(lang, ['c2.view', 'users.view']);
    const language = lang === 'he' ? 'שפה' : 'Language';
    const account = lang === 'he' ? 'חשבון' : 'Account';
    await user.click(await screen.findByRole('button', { name: language }));
    expect(await screen.findByRole('combobox', { name: language })).toBeVisible();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: account }));
    const menu = await screen.findByRole('dialog', { name: account });
    expect(within(menu).getByRole('link')).toHaveAttribute('href', '/admin/users');
    expect(
      screen.getByRole('link', {
        name: lang === 'he' ? 'חזרה לרשימת האירועים' : 'Back to incidents',
      }),
    ).toHaveAttribute('href', '/');
  });
});

describe('incident states without the map keep language and account controls', () => {
  test.each([
    ['loading', 'Loading the incident…'],
    ['failed', 'cannot be shown'],
  ] as const)('%s', (incident, text) => {
    renderApp({ route: '/incidents/abc', incident });
    expect(screen.getByText(new RegExp(text))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Language' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Account' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to incidents' })).toBeInTheDocument();
  });
});

describe('screens without a map keep their header (until S6U-13)', () => {
  test('the home screen still has the app header with the language switch', () => {
    renderApp({ route: '/' });
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Language' })).toBeInTheDocument();
  });
});
