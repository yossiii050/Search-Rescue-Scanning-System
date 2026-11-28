import type { LogEntry } from '@sar/contracts';
import type { TFunction } from 'i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import { formatCoordinates, formatDateTime, formatMetres } from '../../../shared/lib/format';

/** All 20 log entry types of D7 (ICD-004 §6, ADR-0021). */
export const D7_LOG_ENTRY_TYPES = [
  'incident-opened',
  'incident-details-changed',
  'search-area-changed',
  'coverage-settings-changed',
  'search-ended',
  'incident-closed',
  'incident-close-overridden',
  'reference-point-added',
  'reference-point-changed',
  'reference-point-moved',
  'subject-added',
  'subject-changed',
  'subject-photo-changed',
  'subject-photo-removed',
  'subject-sensitive-fields-changed',
  'subject-resolved',
  'participation-created',
  'participation-state-changed',
  'manual-entry',
  'correction',
] as const;

interface FieldChange {
  field: string;
  old?: unknown;
  new?: unknown;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function stringifyValue(value: unknown): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  const rec = asRecord(value);
  if (rec && typeof rec.lat === 'number' && typeof rec.lon === 'number') {
    return formatCoordinates(rec.lat, rec.lon);
  }
  return JSON.stringify(value);
}

function formatChanges(data: Record<string, unknown>, t: TFunction): string {
  if (!Array.isArray(data.changes)) return '';
  const parts: string[] = [];
  for (const item of data.changes) {
    const rec = asRecord(item) as FieldChange | undefined;
    if (!rec || typeof rec.field !== 'string') continue;
    parts.push(
      t('event-log:details.changeItem', {
        field: rec.field,
        oldValue: stringifyValue(rec.old),
        newValue: stringifyValue(rec.new),
      }),
    );
  }
  return parts.join('; ');
}

/**
 * Formats the structured `data` of a log entry into localised display text (ADR-0017, ADR-0021).
 * For `subject-sensitive-fields-changed`, only the field names (`changedFields`) and timestamp
 * (`occurredAt`) are ever rendered — never any sensitive value (S5-17 AC 4, FR-209 AC 2).
 */
export function formatLogEntryDetails(entry: LogEntry, t: TFunction, language: string): string {
  const data = entry.data ?? {};
  switch (entry.type) {
    case 'subject-sensitive-fields-changed': {
      const fields = Array.isArray(data.changedFields)
        ? data.changedFields.filter((f): f is string => typeof f === 'string')
        : [];
      const occurredAt =
        typeof data.occurredAt === 'string' ? formatDateTime(data.occurredAt, language) : undefined;
      if (fields.length === 0) return '';
      return occurredAt
        ? t('event-log:details.sensitiveFieldsAt', {
            fields: fields.join(', '),
            time: occurredAt,
          })
        : t('event-log:details.sensitiveFields', { fields: fields.join(', ') });
    }
    case 'incident-opened': {
      const parts: string[] = [];
      if (typeof data.name === 'string') parts.push(data.name);
      if (typeof data.mode === 'string') parts.push(codeLabel(t, 'mode', data.mode));
      if (typeof data.radiusM === 'number') parts.push(formatMetres(data.radiusM, language));
      return parts.join(' · ');
    }
    case 'incident-details-changed':
    case 'search-area-changed':
    case 'coverage-settings-changed':
    case 'reference-point-changed':
    case 'reference-point-moved':
    case 'subject-changed':
    case 'participation-state-changed':
      return formatChanges(data, t);
    case 'incident-closed': {
      const outcome =
        typeof data.outcome === 'string' ? codeLabel(t, 'incidentOutcomes', data.outcome) : '';
      const outcomeText = typeof data.outcomeText === 'string' ? data.outcomeText : '';
      return [outcome, outcomeText].filter(Boolean).join(' — ');
    }
    case 'incident-close-overridden': {
      const reason = typeof data.reason === 'string' ? data.reason : '';
      const unaccounted = Array.isArray(data.unaccounted)
        ? data.unaccounted
            .map((item) => {
              const rec = asRecord(item);
              return typeof rec?.displayName === 'string' ? rec.displayName : undefined;
            })
            .filter((name): name is string => Boolean(name))
        : [];
      if (unaccounted.length > 0) {
        return t('event-log:details.closeOverridden', {
          reason,
          names: unaccounted.join(', '),
        });
      }
      return reason;
    }
    case 'reference-point-added': {
      const parts: string[] = [];
      if (typeof data.type === 'string') parts.push(codeLabel(t, 'referencePointTypes', data.type));
      const loc = asRecord(data.location);
      if (loc && typeof loc.lat === 'number' && typeof loc.lon === 'number') {
        parts.push(formatCoordinates(loc.lat, loc.lon));
      }
      return parts.join(' · ');
    }
    case 'subject-added':
      return typeof data.displayLabel === 'string' ? data.displayLabel : '';
    case 'subject-resolved': {
      const outcome =
        typeof data.outcome === 'string' ? codeLabel(t, 'subjectOutcomes', data.outcome) : '';
      const outcomeText = typeof data.outcomeText === 'string' ? data.outcomeText : '';
      return [outcome, outcomeText].filter(Boolean).join(' — ');
    }
    case 'participation-created':
      return typeof data.displayName === 'string' ? data.displayName : '';
    case 'search-ended':
    case 'subject-photo-changed':
    case 'subject-photo-removed':
    case 'manual-entry':
    case 'correction':
    default:
      return '';
  }
}
