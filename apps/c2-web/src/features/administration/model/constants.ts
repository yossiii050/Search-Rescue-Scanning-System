import { ApiError } from '@sar/api-client';
import type { TFunction } from 'i18next';
import { codeLabel } from '../../../shared/lib/code-label';

/** Global role codes of FR-106 AC 1 (open catalog; display text comes from `codes:roles.*`). */
export const GLOBAL_ROLE_CODES = [
  'system-administrator',
  'incident-commander',
  'c2-operator',
  'exercise-controller',
] as const;

export interface ActionErrorInfo {
  message: string;
  isConflict: boolean;
}

/**
 * Translates backend `ApiError` reason codes (e.g. `roles.last-admin`, `concurrency.version-conflict`)
 * using `packages/i18n` (ADR-0017, ADR-0015, S4-14 AC 4).
 */
export function describeApiError(error: unknown, t: TFunction): ActionErrorInfo {
  if (error instanceof ApiError) {
    const isConflict = error.status === 409 || error.reasonCode === 'concurrency.version-conflict';
    if (error.reasonCode) {
      return {
        message: codeLabel(t, 'reasonCode', error.reasonCode),
        isConflict,
      };
    }
    if (isConflict) {
      return {
        message: codeLabel(t, 'reasonCode', 'concurrency.version-conflict'),
        isConflict: true,
      };
    }
  }
  return {
    message: t('administration:detail.genericError'),
    isConflict: false,
  };
}
