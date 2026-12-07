import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { renderApp } from '../test/render-app';

describe('language switch (S8-01 AC 4)', () => {
  test('Hebrew sets a right-to-left root, English a left-to-right root', async () => {
    renderApp({ lang: 'he' });
    expect(document.documentElement).toHaveAttribute('lang', 'he');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'שפה' }), 'en');
    expect(document.documentElement).toHaveAttribute('lang', 'en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Lifeline');

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'he');
    expect(document.documentElement).toHaveAttribute('lang', 'he');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('קו חיים');
  });

  test('offers every language of packages/i18n by its own name', () => {
    renderApp();
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['English', 'עברית']);
  });

  test('the choice is remembered in localStorage', async () => {
    renderApp({ lang: 'he' });
    await userEvent.selectOptions(screen.getByRole('combobox'), 'en');
    expect(globalThis.localStorage.getItem('sar.field.language')).toBe('en');
  });

  test('the switch works when storage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    renderApp({ lang: 'he' });
    await userEvent.selectOptions(screen.getByRole('combobox'), 'en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    vi.restoreAllMocks();
  });
});
