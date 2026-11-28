import { ApiError } from '@sar/api-client';
import { defaultLanguage, namespaces, resources } from '@sar/i18n';
import i18next from 'i18next';
import { describe, expect, test } from 'vitest';
import { describeCommandError } from './errors';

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

describe('describeCommandError (ADR-0004, ADR-0015, FR-709)', () => {
  test('translates known RFC 9457 reason codes in English and Hebrew', () => {
    const en = createTestI18n('en');
    const he = createTestI18n('he');
    const err = new ApiError(422, {
      type: 'https://sar.local/errors/incident.not-open',
      status: 422,
      reasonCode: 'incident.not-open',
    });

    const enInfo = describeCommandError(err, en.t, 'en');
    const heInfo = describeCommandError(err, he.t, 'he');
    expect(enInfo.reasonCode).toBe('incident.not-open');
    expect(enInfo.message).toBe('This incident is closed and read-only');
    expect(heInfo.message).toBe('האירוע סגור ומוצג לקריאה בלבד');
    expect(enInfo.isConflict).toBe(false);
  });

  test('extracts changedBy and changedAt on 409 concurrency.version-conflict (FR-709)', () => {
    const en = createTestI18n('en');
    const err = new ApiError(409, {
      type: 'https://sar.local/errors/concurrency.version-conflict',
      status: 409,
      reasonCode: 'concurrency.version-conflict',
      data: {
        currentVersion: 4,
        changedBy: 'operator-2',
        changedAt: '2026-11-27T10:15:00.000Z',
      },
    } as never);

    const info = describeCommandError(err, en.t, 'en');
    expect(info.isConflict).toBe(true);
    expect(info.conflict).toEqual({
      currentVersion: 4,
      changedBy: 'operator-2',
      changedAt: '2026-11-27T10:15:00.000Z',
    });
    expect(info.message).toContain('operator-2');
  });

  test('extracts field hint when present on Problem Details', () => {
    const en = createTestI18n('en');
    const err = new ApiError(422, {
      type: 'https://sar.local/errors/catalog.unknown-code',
      status: 422,
      reasonCode: 'catalog.unknown-code',
      data: { field: 'type', value: 'unknown-x' },
    } as never);

    const info = describeCommandError(err, en.t, 'en');
    expect(info.field).toBe('type');
    expect(info.message).toBe('Unknown catalog code');
  });
});
