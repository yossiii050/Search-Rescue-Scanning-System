import type { LogEntry } from '@sar/contracts';
import { resources } from '@sar/i18n';
import i18next from 'i18next';
import { describe, expect, test } from 'vitest';
import { codeLabel } from '../../../shared/lib/code-label';
import { D7_LOG_ENTRY_TYPES, formatLogEntryDetails } from './format-log-entry';

async function makeT(lng: 'en' | 'he') {
  const instance = i18next.createInstance();
  await instance.init({
    lng,
    fallbackLng: 'en',
    resources,
    interpolation: { escapeValue: false },
  });
  return instance.t.bind(instance);
}

describe('formatLogEntryDetails and D7 / OQ-033 i18n coverage (S5-17 AC 3, AC 4)', () => {
  test.each(['en', 'he'] as const)(
    'every D7 log entry type has localised text in %s and unknown types fall back to code',
    async (lang) => {
      const t = await makeT(lang);
      expect(D7_LOG_ENTRY_TYPES).toHaveLength(20);
      for (const code of D7_LOG_ENTRY_TYPES) {
        const label = codeLabel(t, 'logEntryTypes', code);
        expect(label, `Missing ${lang} label for ${code}`).toBeTruthy();
        expect(label, `Untranslated ${lang} label for ${code}`).not.toBe(code);
      }
      expect(codeLabel(t, 'logEntryTypes', 'future-unknown-type')).toBe('future-unknown-type');
    },
  );

  test.each(['en', 'he'] as const)(
    'every ICD-005 §1.6 OQ-033 security event kind and reasonCode has localised text in %s',
    async (lang) => {
      const t = await makeT(lang);
      const kinds = [
        'login-succeeded',
        'login-failed',
        'login-locked',
        'session-revoked',
        'token-refresh-failed',
      ];
      const reasons = [
        'login.invalid-credentials',
        'login.user-disabled',
        'login.user-locked',
        'login.invalid-client',
        'login.rejected',
        'token.refresh-rejected',
        'user.blocked',
        'credentials.reset',
      ];
      for (const kind of kinds) {
        expect(codeLabel(t, 'kind', kind)).not.toBe(kind);
      }
      for (const reason of reasons) {
        expect(codeLabel(t, 'reasonCode', reason)).not.toBe(reason);
      }
    },
  );

  test('subject-sensitive-fields-changed renders only field names and timestamp, never any sensitive value (S5-17 AC 4)', async () => {
    const t = await makeT('en');
    const entry: LogEntry = {
      entryId: 'e-1',
      incidentId: 'inc-1',
      logSeq: 7,
      serverTime: '2026-11-27T10:00:00Z',
      actor: 'Commander Dana',
      type: 'subject-sensitive-fields-changed',
      refs: [{ kind: 'subject', id: 'sub-1' }],
      data: {
        changedFields: ['sensitiveBackground', 'contacts'],
        occurredAt: '2026-11-27T10:00:00Z',
        leakedSecret: 'SECRET_MEDICAL_DIAGNOSIS',
      },
    };
    const formatted = formatLogEntryDetails(entry, t, 'en');
    expect(formatted).toContain('sensitiveBackground, contacts');
    expect(formatted).not.toContain('SECRET_MEDICAL_DIAGNOSIS');
  });
});
