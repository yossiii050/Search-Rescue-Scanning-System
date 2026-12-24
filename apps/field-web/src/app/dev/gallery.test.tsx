import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { renderApp } from '../../test/render-app';

describe('GalleryScreen smoke test (S8-20 AC 3, S9-05)', () => {
  test.each([
    { lang: 'he', dir: 'rtl' },
    { lang: 'en', dir: 'ltr' },
  ] as const)(
    'renders the component gallery in $lang ($dir) without errors and exercises interactive primitives',
    async ({ lang, dir }) => {
      renderApp({ route: '/__gallery', lang });

      expect(
        await screen.findByRole('heading', { name: 'Primitive gallery', level: 1 }),
      ).toBeInTheDocument();
      expect(document.documentElement).toHaveAttribute('lang', lang);
      expect(document.documentElement).toHaveAttribute('dir', dir);

      // Core primitive sections render cleanly.
      expect(screen.getByRole('button', { name: 'Primary action' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Disabled primary' })).toBeDisabled();
      expect(screen.getByRole('checkbox', { name: 'I have read and agree' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Send SOS/ })).toBeInTheDocument();
      expect(screen.getAllByRole('status').length).toBeGreaterThanOrEqual(3);

      // Interactive overlays toggle cleanly without errors.
      fireEvent.click(screen.getByRole('button', { name: 'Show bottom sheet' }));
      expect(screen.getByRole('button', { name: 'Toggle details' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Open critical takeover' }));
      expect(screen.getByRole('alertdialog', { name: 'Evacuate sector now' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }));
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    },
  );
});
