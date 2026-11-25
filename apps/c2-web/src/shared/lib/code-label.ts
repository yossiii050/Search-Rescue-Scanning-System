import type { TFunction } from 'i18next';

/**
 * The translation of a code from an open catalog of the contracts (`codes:<catalog>.<code>`,
 * ADR-0017). A code this client has no translation for shows as the code itself, never as nothing
 * (conventions §6 rule 3).
 */
export function codeLabel(t: TFunction, catalog: string, code: string): string {
  const key = `codes:${catalog}.${code}`;
  return t(key, { defaultValue: code });
}
