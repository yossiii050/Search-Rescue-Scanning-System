import { ApiError } from '@sar/api-client';
import type { TFunction } from 'i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatDateTime } from '../../../shared/lib/format';

interface ConflictInfo {
  readonly currentVersion?: number;
  readonly changedBy?: string;
  readonly changedAt?: string;
}

export interface CommandErrorInfo {
  readonly message: string;
  readonly reasonCode: string | undefined;
  readonly status: number | undefined;
  readonly isConflict: boolean;
  readonly conflict: ConflictInfo | undefined;
  readonly field: string | undefined;
  readonly data: Readonly<Record<string, unknown>> | undefined;
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function readProblemData(error: ApiError): Readonly<Record<string, unknown>> | undefined {
  const problem = error.problem as Readonly<Record<string, unknown>> | undefined;
  if (!problem) return undefined;
  const nested = asRecord(problem.data);
  if (nested) return nested;
  return problem;
}

/**
 * Translates an API error (RFC 9457 Problem Details, ADR-0004) into a structured UI description.
 * Extracts optimistic-concurrency conflict metadata (ADR-0015, FR-709) and optional `field` hints.
 */
export function describeCommandError(
  error: unknown,
  t: TFunction,
  language: string,
): CommandErrorInfo {
  if (error instanceof ApiError) {
    const reasonCode = error.reasonCode;
    const data = readProblemData(error);
    const field = typeof data?.field === 'string' ? data.field : undefined;
    const isConflict = error.status === 409 && reasonCode === 'concurrency.version-conflict';

    if (isConflict) {
      const changedBy = typeof data?.changedBy === 'string' ? data.changedBy : undefined;
      const changedAt = typeof data?.changedAt === 'string' ? data.changedAt : undefined;
      const currentVersion =
        typeof data?.currentVersion === 'number' ? data.currentVersion : undefined;
      const conflict: ConflictInfo = {
        ...(currentVersion !== undefined ? { currentVersion } : {}),
        ...(changedBy !== undefined ? { changedBy } : {}),
        ...(changedAt !== undefined ? { changedAt } : {}),
      };
      const message =
        changedBy !== undefined && changedAt !== undefined
          ? t('incidents:errors.conflictDetails', {
              actor: changedBy,
              time: formatDateTime(changedAt, language),
            })
          : codeLabel(t, 'reasonCode', 'concurrency.version-conflict');
      return {
        message,
        reasonCode,
        status: error.status,
        isConflict: true,
        conflict,
        field,
        data,
      };
    }

    const message = reasonCode
      ? codeLabel(t, 'reasonCode', reasonCode)
      : t('incidents:errors.requestFailed', { status: error.status });

    return {
      message,
      reasonCode,
      status: error.status,
      isConflict: false,
      conflict: undefined,
      field,
      data,
    };
  }

  return {
    message: t('incidents:errors.unexpected'),
    reasonCode: undefined,
    status: undefined,
    isConflict: false,
    conflict: undefined,
    field: undefined,
    data: undefined,
  };
}
