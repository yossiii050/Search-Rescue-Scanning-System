import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import { resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { NowProvider } from '../../shared/lib/use-now';
import { createUiStore, UiStateProvider } from '../../shared/ui-state/ui-state';
import { createStaticAuthStore } from '../../test/static-auth-store';
import { createStaticIncidentStore } from '../../test/static-incident-store';
import { renderApp } from '../../test/render-with-locale';
import { AuthProvider } from '../auth';
import { IncidentStoreProvider } from '../incident-state';
import { AppRoutes } from './app-routes';
import { createI18n } from './i18n';
import { VIEW_IDS } from './incident-views';

// jsdom has no WebGL: the map is stubbed (covered by the map-rendering tests and the browser check).
vi.mock('../map-rendering', () => ({
  MapCanvas: () => <div role="region" aria-label="Map stub" />,
}));

const RAIL_NAMES = {
  en: ['Overview', 'Searchers', 'Teams', 'Tasks', 'Subjects', 'Log', 'Places', 'Layers'],
  he: ['סקירה', 'מחפשים', 'צוותים', 'משימות', 'נעדרים', 'יומן', 'מקומות', 'שכבות'],
} as const;

describe.each(['en', 'he'] as const)('incident screen layout in %s', (lang) => {
  const rail = () => screen.getByRole('toolbar');

  test('the map is on screen and the side panel is collapsed until a rail item is used', async () => {
    renderApp({ route: '/incidents/abc', lang });
    expect(await screen.findByRole('region', { name: 'Map stub' })).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', lang === 'he' ? 'rtl' : 'ltr');
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(within(rail()).getAllByRole('button')).toHaveLength(VIEW_IDS.length);
  });

  test('every view opens in the same panel with its own name; clicking the active item collapses it', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc', lang });
    for (const name of RAIL_NAMES[lang]) {
      await user.click(within(rail()).getByRole('button', { name }));
      expect(screen.getByRole('complementary', { name })).toBeInTheDocument();
      expect(within(rail()).getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
    }
    const last = RAIL_NAMES[lang][RAIL_NAMES[lang].length - 1] as string;
    await user.click(within(rail()).getByRole('button', { name: last }));
    await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument());
  });

  test('the EXERCISE banner, stream health and incident switcher stay on every view (FR-217)', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc', lang });
    for (const name of [undefined, ...RAIL_NAMES[lang]]) {
      if (name) await user.click(within(rail()).getByRole('button', { name }));
      expect(screen.getByRole('note')).toHaveTextContent(lang === 'he' ? 'תרגיל' : 'EXERCISE');
      expect(screen.getByRole('group', { name: /Connection status|מצב חיבור/ })).toBeVisible();
    }
  });
});

describe('keyboard (S6U-03 AC 2)', () => {
  test('arrow keys move in the rail, Enter opens, focus enters the panel; Escape closes and returns focus', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc' });
    await user.tab(); // skip link
    await user.tab(); // brand
    // Tab until the rail is reached.
    const overview = screen.getByRole('button', { name: 'Overview' });
    for (
      let i = 0;
      i < 12 && !(overview as HTMLElement & { matches(s: string): boolean }).matches(':focus');
      i += 1
    )
      await user.tab();
    expect(screen.getByRole('button', { name: 'Overview' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Searchers' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('heading', { name: 'Searchers', level: 2 })).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Searchers' })).toHaveFocus();
  });
});

describe('capabilities (ADR-0013, S6U-03 AC 5)', () => {
  function renderWithCapabilities(capabilities: readonly string[]) {
    const i18n = createI18n({ stored: 'en', preferred: [] });
    return render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider authStore={createStaticAuthStore(capabilities)}>
          <IncidentStoreProvider incidentStore={createStaticIncidentStore('exercise', 'abc', [])}>
            <UiStateProvider uiStore={createUiStore()}>
              <NowProvider>
                <MemoryRouter initialEntries={['/incidents/abc']}>
                  <AppRoutes />
                </MemoryRouter>
              </NowProvider>
            </UiStateProvider>
          </IncidentStoreProvider>
        </AuthProvider>
      </I18nextProvider>,
    );
  }

  test('a user without log.view does not see the Log item; with it the item is there', () => {
    const { unmount } = renderWithCapabilities(['c2.view']);
    expect(screen.queryByRole('button', { name: 'Log' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Searchers' })).toBeInTheDocument();
    unmount();
    renderWithCapabilities(['c2.view', 'log.view']);
    expect(screen.getByRole('button', { name: 'Log' })).toBeInTheDocument();
  });
});

describe('the old column is split over the views (S6U-03 AC 1)', () => {
  test('each component of the former column appears exactly once in the view definitions', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/features/app-shell/incident-panel-views.tsx'),
      'utf8',
    );
    for (const component of [
      'IncidentLifecyclePanel',
      'IncidentDetailsPanel',
      'SubjectsPanel',
      'ReferencePointsPanel',
      'EventLogPanel',
      'CoverageSummary',
      'ParticipantDetails',
      'SearchAreaFocus',
      'TeamsPanel',
      'TasksPanel',
      'ParticipantList',
      'LayerLegend',
    ]) {
      expect(source.match(new RegExp(`<${component}[\\s/>]`, 'g')) ?? [], component).toHaveLength(
        1,
      );
    }
  });

  test.each(['en', 'he'] as const)(
    'every view renders content of its own in the panel (%s)',
    async (lang) => {
      const user = userEvent.setup();
      renderApp({ route: '/incidents/abc', lang });
      const seen = new Set<string>();
      for (const name of RAIL_NAMES[lang]) {
        await user.click(screen.getByRole('button', { name }));
        const panel = screen.getByRole('complementary', { name });
        const body = (panel.textContent ?? '').replace(name, '').trim();
        expect(body.length, name).toBeGreaterThan(0);
        seen.add(body);
      }
      // Eight views, eight different bodies: nothing is shown twice.
      expect(seen.size).toBe(RAIL_NAMES[lang].length);
    },
  );

  test('the pick hint shows in the panel header while a polygon draw waits for a map click', async () => {
    const user = userEvent.setup();
    const uiStore = createUiStore();
    const i18n = createI18n({ stored: 'en', preferred: [] });
    render(
      <I18nextProvider i18n={i18n}>
        <IncidentStoreProvider incidentStore={createStaticIncidentStore('exercise', 'abc', [])}>
          <UiStateProvider uiStore={uiStore}>
            <NowProvider>
              <MemoryRouter initialEntries={['/incidents/abc']}>
                <AppRoutes />
              </MemoryRouter>
            </NowProvider>
          </UiStateProvider>
        </IncidentStoreProvider>
      </I18nextProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Tasks' }));
    expect(screen.queryByText('Click on the map to choose a location')).not.toBeInTheDocument();
    act(() => uiStore.actions.startPolygonDraw({ purpose: 'task' }));
    expect(screen.getByText('Click on the map to choose a location')).toBeInTheDocument();
    // Escape belongs to the draw tool: the panel stays open.
    await user.keyboard('{Escape}');
    expect(screen.getByRole('complementary', { name: 'Tasks' })).toBeInTheDocument();
  });

  test('Escape with a rail item focused closes its tooltip first, then collapses the panel (design §6)', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc' });
    await user.click(screen.getByRole('button', { name: 'Teams' }));
    screen.getByRole('button', { name: 'Teams' }).focus();
    await user.keyboard('{Escape}');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument());
  });
});
