import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import { renderApp } from '../../test/render-with-locale';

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
  test('expanded by default with its empty state; no send control; collapses and expands', async () => {
    const user = userEvent.setup();
    renderApp({ route: '/incidents/abc', lang });
    const dock = await screen.findByRole('region', { name: NAMES[lang].title });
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
