import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { renderApp } from '../../test/render-with-locale';

const mounts = vi.hoisted(() => ({ live: 0, total: 0 }));
vi.mock('../map-rendering', () => ({
  MapCanvas: () => <div role="region" aria-label="Map stub" />,
  DroneView: () => {
    // The second map is counted while it exists: it must exist only while the window is open.
    useEffect(() => {
      mounts.live += 1;
      mounts.total += 1;
      return () => {
        mounts.live -= 1;
      };
    }, []);
    return <div>preview</div>;
  },
}));

const TITLE = { en: 'Drone view', he: 'תצוגת רחפן' };
const BUTTON = { en: 'Drone view', he: 'תצוגת רחפן' };
const CLOSE = { en: 'Close the drone view', he: 'סגור את תצוגת הרחפן' };

describe.each(['en', 'he'] as const)(
  'drone view teaser in %s (S6U-16 AC 1, AC 2, AC 3)',
  (lang) => {
    test('the top-bar button shows a Soon badge; the window opens, and closes with X, the button, and Escape', async () => {
      const user = userEvent.setup();
      renderApp({ route: '/incidents/abc', lang });
      const button = await screen.findByRole('button', { name: new RegExp(BUTTON[lang]) });
      expect(within(button).getByText(lang === 'he' ? 'בקרוב' : 'Soon')).toBeInTheDocument();
      expect(mounts.live).toBe(0); // no second map while closed

      await user.click(button);
      expect(await screen.findByRole('region', { name: BUTTON[lang] })).toBeInTheDocument();
      expect(screen.getByRole('region', { name: TITLE[lang] })).toBeInTheDocument();
      await waitFor(() => expect(mounts.live).toBe(1));

      await user.click(screen.getByRole('button', { name: CLOSE[lang] }));
      await waitFor(() => expect(mounts.live).toBe(0));
      expect(screen.queryByRole('region', { name: TITLE[lang] })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: new RegExp(BUTTON[lang]) }));
      expect(await screen.findByRole('region', { name: TITLE[lang] })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: new RegExp(BUTTON[lang]) }));
      await waitFor(() => expect(mounts.live).toBe(0));
    });

    test('Escape closes the window and nothing else', async () => {
      const user = userEvent.setup();
      renderApp({ route: '/incidents/abc', lang });
      await user.click(await screen.findByRole('button', { name: new RegExp(BUTTON[lang]) }));
      await screen.findByRole('region', { name: TITLE[lang] });
      await user.keyboard('{Escape}');
      await waitFor(() => expect(mounts.live).toBe(0));
      expect(screen.queryByRole('region', { name: TITLE[lang] })).not.toBeInTheDocument();
    });
  },
);

test('the window is never a live feed: no LIVE or REC text in the window', async () => {
  const user = userEvent.setup();
  renderApp({ route: '/incidents/abc', lang: 'en' });
  await user.click(await screen.findByRole('button', { name: /Drone view/ }));
  const region = await screen.findByRole('region', { name: TITLE.en });
  expect(region.textContent).not.toMatch(/\bLIVE\b|\bREC\b/);
  expect(mounts.total).toBeGreaterThan(0);
});
