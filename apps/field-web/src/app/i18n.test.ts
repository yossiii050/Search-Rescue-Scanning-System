import { afterEach, describe, expect, test, vi } from 'vitest';
import { applyDocumentLanguage, createFieldI18n } from './i18n';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createFieldI18n', () => {
  test('starts in Hebrew, right to left, by default', () => {
    globalThis.localStorage.clear();
    const i18n = createFieldI18n();
    expect(i18n.language).toBe('he');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(document.title).toBe('SAR שטח');
  });

  test('a stored choice wins', () => {
    const i18n = createFieldI18n({ stored: 'en' });
    expect(i18n.language).toBe('en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    expect(document.title).toBe('SAR Field');
  });

  test('an unsupported stored choice falls back to Hebrew', () => {
    expect(createFieldI18n({ stored: 'fr' }).language).toBe('he');
  });

  test('works when storage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const i18n = createFieldI18n();
    expect(i18n.language).toBe('he');
    await expect(i18n.changeLanguage('en')).resolves.toBeTypeOf('function');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
  });

  test('the field namespaces are loaded in both languages', () => {
    const he = createFieldI18n({ stored: 'he' });
    expect(he.t('field-codes:participationState.pending-approval')).toBe('ממתין לאישור');
    const en = createFieldI18n({ stored: 'en' });
    expect(en.t('field-codes:participationState.pending-approval')).toBe('Waiting for approval');
  });
});

describe('applyDocumentLanguage', () => {
  test('sets lang and dir of the document root', () => {
    applyDocumentLanguage('en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    applyDocumentLanguage('he');
    expect(document.documentElement).toHaveAttribute('lang', 'he');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
  });
});
