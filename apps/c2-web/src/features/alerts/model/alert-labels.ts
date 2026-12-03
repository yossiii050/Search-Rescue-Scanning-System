import type { TFunction } from 'i18next';
import { codeLabel } from '../../../shared/lib/code-label';

/**
 * Translates an alert `type` from `codes:type.<type>`. An unknown type falls back to the generic
 * text of its `level` (`codes:level.<level>`) per ICD-002 §5.14 rule 6 and ADR-0025 rule 2.
 */
export function getAlertTypeLabel(t: TFunction, type: string, level: string): string {
  const translated = t(`codes:type.${type}`, { defaultValue: '' });
  if (translated.length > 0) return translated;
  return codeLabel(t, 'level', level);
}
