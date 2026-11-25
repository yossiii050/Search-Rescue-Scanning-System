import { resources } from '@sar/i18n';
import i18next from 'i18next';
import { describe, expect, test } from 'vitest';
import { codeLabel } from './code-label';

function translator(lng: string) {
  const instance = i18next.createInstance();
  void instance.init({
    resources,
    lng,
    ns: ['codes'],
    defaultNS: 'common',
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return instance.t;
}

describe('codeLabel (ADR-0017, conventions §6 rule 3)', () => {
  test('translates a known code in the language of the UI', () => {
    expect(codeLabel(translator('en'), 'commStatus', 'no-comms')).toBe('No comms');
    expect(codeLabel(translator('he'), 'commStatus', 'lost-contact')).toBe('איבוד קשר');
  });

  test('an unknown code shows as the code itself, never as nothing', () => {
    const t = translator('en');
    expect(codeLabel(t, 'commStatus', 'brand-new-status')).toBe('brand-new-status');
    expect(codeLabel(t, 'nothing-like-this', 'x')).toBe('x');
  });
});
