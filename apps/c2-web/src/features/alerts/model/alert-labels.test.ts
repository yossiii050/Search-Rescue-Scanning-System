import { defaultLanguage, namespaces, resources } from '@sar/i18n';
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import { getAlertTypeLabel } from './alert-labels';

function createTestI18n(lang: string) {
  const instance = i18next.createInstance();
  void instance.init({
    resources,
    lng: lang,
    fallbackLng: defaultLanguage,
    ns: [...namespaces],
    defaultNS: 'common',
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return instance;
}

describe('getAlertTypeLabel (ICD-002 §5.14 rule 6, ADR-0025 rule 2)', () => {
  it('returns the translated label for known alert types in en and he', () => {
    const en = createTestI18n('en');
    const he = createTestI18n('he');

    expect(getAlertTypeLabel(en.t, 'sos', 'critical')).toBe('SOS');
    expect(getAlertTypeLabel(en.t, 'lost-contact', 'warning')).toBe('Lost contact');
    expect(getAlertTypeLabel(he.t, 'lost-contact', 'warning')).not.toBe('lost-contact');
    expect(getAlertTypeLabel(he.t, 'lost-contact', 'warning').length).toBeGreaterThan(0);
  });

  it('falls back to the generic level text for unknown alert types', () => {
    const en = createTestI18n('en');
    const he = createTestI18n('he');

    expect(getAlertTypeLabel(en.t, 'future-custom-alert', 'critical')).toBe('Critical');
    expect(getAlertTypeLabel(en.t, 'future-custom-alert', 'warning')).toBe('Warning');
    expect(getAlertTypeLabel(en.t, 'future-custom-alert', 'info')).toBe('Info');
    expect(getAlertTypeLabel(he.t, 'future-custom-alert', 'critical')).toBe(
      he.t('codes:level.critical'),
    );
  });
});
