import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { renderApp, renderWithLocale } from '../../test/render-with-locale';
import { createUiStore, UiStateProvider } from '../../shared/ui-state/ui-state';
import { ChatDock } from './chat-dock';

// jsdom has no WebGL or Worker: without the stub the lazily loaded map throws whenever it arrives before the test ends.
vi.mock('../map-rendering', () => ({ MapCanvas: () => null }));

const NAMES = {
  en: {
    title: 'Chat',
    collapse: 'Collapse the chat',
    expand: 'Expand the chat',
    empty: 'Messaging will appear here',
  },
  he: {
    title: "צ'אט",
    collapse: "כווץ את הצ'אט",
    expand: "פתח את הצ'אט",
    empty: 'ההודעות יופיעו כאן',
  },
} as const;

describe.each(['en', 'he'] as const)('chat dock in %s (S6U-12)', (lang) => {
  test('collapsed by default; expands to its empty state; no send control; collapses again', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc', lang });
    const dock = await screen.findByRole('region', { name: NAMES[lang].title });
    expect(within(dock).queryByText(NAMES[lang].empty)).toBeNull();
    await user.click(within(dock).getByRole('button', { name: NAMES[lang].expand }));
    expect(within(dock).getByText(NAMES[lang].empty)).toBeInTheDocument();
    expect(within(dock).queryByRole('textbox')).toBeNull();
    expect(within(dock).getAllByRole('button')).toHaveLength(1); // only the toggle

    const toggle = within(dock).getByRole('button', { name: NAMES[lang].collapse });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.click(toggle);
    expect(within(dock).queryByText(NAMES[lang].empty)).toBeNull();
    const expand = within(dock).getByRole('button', { name: NAMES[lang].expand });
    expect(expand).toHaveAttribute('aria-expanded', 'false');

    expand.focus();
    await user.keyboard('{Enter}');
    expect(within(dock).getByText(NAMES[lang].empty)).toBeInTheDocument();
  });
});

describe('chat dock placement and state (S6U-12 AC 1 and 3)', () => {
  test('the dock is chrome on the inline-end edge, so the camera keeps it clear', async () => {
    renderApp({ route: '/incidents/abc', lang: 'en' });
    const dock = await screen.findByRole('region', { name: 'Chat' });
    expect(dock).toHaveAttribute('data-chrome-edge', 'end');
  });

  test('aria-controls points at the body only while the body is rendered', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc', lang: 'en' });
    const dock = await screen.findByRole('region', { name: 'Chat' });
    const expand = within(dock).getByRole('button', { name: 'Expand the chat' });
    expect(expand).not.toHaveAttribute('aria-controls');
    await user.click(expand);
    expect(within(dock).getByRole('button', { name: 'Collapse the chat' })).toHaveAttribute(
      'aria-controls',
    );
  });

  test('the chosen state is kept in the app store when the dock is remounted', async () => {
    const user = userEvent.setup();
    const uiStore = createUiStore();
    const { unmount } = renderWithLocale(
      <UiStateProvider uiStore={uiStore}>
        <ChatDock />
      </UiStateProvider>,
      { lang: 'en' },
    );
    await user.click(screen.getByRole('button', { name: 'Expand the chat' }));
    unmount();
    renderWithLocale(
      <UiStateProvider uiStore={uiStore}>
        <ChatDock />
      </UiStateProvider>,
      { lang: 'en' },
    );
    expect(screen.getByRole('button', { name: 'Collapse the chat' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });
});
