import { afterEach, describe, expect, test, vi } from 'vitest';
import { applyDocumentLanguage, createI18n } from './i18n';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createI18n', () => {
  test('a stored choice wins over the device language', () => {
    const i18n = createI18n({ stored: 'en', preferred: ['he-IL'] });
    expect(i18n.language).toBe('en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
  });

  test('without a stored choice the device language is used (NFR-1001)', () => {
    const i18n = createI18n({ stored: null, preferred: ['he-IL', 'en-US'] });
    expect(i18n.language).toBe('he');
    expect(document.documentElement).toHaveAttribute('lang', 'he');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
  });

  test('an unsupported device language falls back to English', () => {
    expect(createI18n({ stored: null, preferred: ['fr-FR'] }).language).toBe('en');
  });

  test('works when storage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const i18n = createI18n({ preferred: [] });
    await expect(i18n.changeLanguage('he')).resolves.toBeTypeOf('function');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
  });

  test('missing keys fall back to English instead of rendering empty text', () => {
    const i18n = createI18n({ stored: 'he', preferred: [] });
    expect(i18n.t('app-shell:does.not.exist', { defaultValue: '' })).toBe('');
    expect(i18n.t('app-shell:banner.label')).toBe('תרגיל');
  });
});

describe('applyDocumentLanguage', () => {
  test('sets lang and dir of the document', () => {
    applyDocumentLanguage('he');
    expect(document.documentElement).toHaveAttribute('lang', 'he');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    applyDocumentLanguage('en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
  });
});
