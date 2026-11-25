import { screen, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { renderWithLocale } from '../../test/render-with-locale';
import { LanguageSwitch } from './language-switch';

// A25: a language that exists only as resources is offered by the switch, without code changes.
vi.mock('@sar/i18n', async (importOriginal) => {
  const original = await importOriginal<typeof import('@sar/i18n')>();
  return {
    ...original,
    languages: [...original.languages, { code: 'xx', name: 'Dummy', dir: 'rtl' as const }],
  };
});

describe('LanguageSwitch', () => {
  test('lists every language of the resources, including a new one', () => {
    renderWithLocale(<LanguageSwitch />);
    const options = within(screen.getByRole('combobox', { name: 'Language' })).getAllByRole(
      'option',
    );
    expect(options.map((o) => o.textContent)).toEqual(['English', 'עברית', 'Dummy']);
    expect(options[2]).toHaveAttribute('dir', 'rtl');
  });
});
