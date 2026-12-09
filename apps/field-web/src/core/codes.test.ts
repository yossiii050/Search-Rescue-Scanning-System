// @vitest-environment node
// i18n completeness of the field codes (S8-02 AC 4): every code the field can show has a text in every language,
// and a code outside a catalog falls back to the group's generic text (OQ-061).
import { languages, resources } from '@sar/i18n';
import { describe, expect, test } from 'vitest';
import { FIELD_CODE_CATALOG, fieldCodeKey, type FieldCodeGroup } from './codes';

const lookup = (language: string, key: string): unknown =>
  key
    .replace(/^field-codes:/, '')
    // Reason codes contain one dot (`report.future-time`); the namespace nests them.
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined,
      resources[language]?.['field-codes'],
    );

const cases = Object.entries(FIELD_CODE_CATALOG).flatMap(([group, codes]) =>
  codes.map((code) => ({ group: group as FieldCodeGroup, code })),
);

describe.each(languages.map((l) => l.code))('field-codes in %s', (language) => {
  test.each(cases)('$group.$code has a text', ({ group, code }) => {
    const text = lookup(language, fieldCodeKey(group, code));
    expect(typeof text === 'string' && text.trim().length > 0).toBe(true);
  });
});

test('both languages are Hebrew and English at least', () => {
  expect(languages.map((l) => l.code)).toEqual(expect.arrayContaining(['he', 'en']));
});

test('a code outside an open catalog uses the generic text', () => {
  expect(fieldCodeKey('fieldNotification', 'something-new')).toBe(
    'field-codes:fieldNotification.unknown',
  );
  expect(fieldCodeKey('downlinkType', 'team-leader-ping')).toBe('field-codes:downlinkType.unknown');
  expect(fieldCodeKey('reasonCode', 'brand.new-reason')).toBe('field-codes:reasonCode.unknown');
  expect(fieldCodeKey('broadcastTemplate', 'no-such-template')).toBe(
    'field-codes:broadcastTemplate.no-such-template', // no generic text: the broadcast shows its `text`
  );
});

test('every broadcast template of the C2 catalog has a field text', () => {
  for (const language of languages.map((l) => l.code)) {
    const c2Templates = Object.keys(
      (resources[language]?.['codes'] as Record<string, Record<string, string>>)[
        'broadcastTemplates'
      ]!,
    );
    for (const code of c2Templates)
      expect(
        lookup(language, fieldCodeKey('broadcastTemplate', code)),
        `${language} ${code}`,
      ).toBeTypeOf('string');
  }
});
