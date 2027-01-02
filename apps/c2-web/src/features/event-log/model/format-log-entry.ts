import type { LogEntry } from '@sar/contracts';
import type { TFunction } from 'i18next';
import { codeLabel } from '../../../shared/lib/code-label';
import {
  formatCoordinates,
  formatCount,
  formatDateTime,
  formatMetres,
  formatPercent,
} from '../../../shared/lib/format';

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

/** The log entry types of participation, team, task, and assignment: the 21 of ICD-004 v0.5 §6, and `assignment-distributed` (ADR-0029). */
export const V5_LOG_ENTRY_TYPES = [
  'participation-approved',
  'participation-released',
  'participation-rejected',
  'participation-removed',
  'participation-accounted-for',
  'participation-team-changed',
  'team-created',
  'team-changed',
  'team-leader-appointed',
  'team-leader-missing',
  'team-invitation-sent',
  'team-invitation-answered',
  'task-created',
  'task-changed',
  'task-assigned',
  'assignment-cancelled',
  'assignment-answered',
  'assignment-outcome-reported',
  'assignment-assignee-left',
  'assignment-distributed',
  'task-closed',
  'task-suspended',
] as const;

/** The 5 log entry types added by ICD-004 v0.6 §6 (Sprint 7: alerts, broadcasts, priority events). */
export const V6_LOG_ENTRY_TYPES = [
  'alert-raised',
  'alert-acknowledged',
  'alert-resolved',
  'broadcast-sent',
  'priority-event-received',
] as const;

/**
 * Returns true when a log entry refers to a `subject-found` report, whose sensitive report text
 * must never appear in the event log view (FR-808, S7-27 AC 2).
 */
export function isSensitiveSubjectFoundEntry(entry: LogEntry): boolean {
  if (entry.type !== 'priority-event-received' && entry.type !== 'alert-raised') return false;
  const data = entry.data as Record<string, unknown> | undefined;
  return data?.type === 'subject-found';
}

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

function formatChanges(
  data: Record<string, unknown>,
  t: TFunction,
  skipFields: readonly string[] = [],
): string {
  if (!Array.isArray(data.changes)) return '';
  const parts: string[] = [];
  for (const item of data.changes) {
    const rec = asRecord(item) as FieldChange | undefined;
    if (!rec || typeof rec.field !== 'string' || skipFields.includes(rec.field)) continue;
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
    case 'participation-team-changed':
    case 'team-changed':
      return formatChanges(data, t);
    case 'team-created':
      return typeof data.name === 'string' ? data.name : '';
    case 'team-leader-appointed':
      return data.replaced === true ? t('event-log:details.leaderReplaced') : '';
    case 'team-leader-missing':
      return typeof data.cause === 'string'
        ? t('event-log:details.leaderMissingCause', { cause: codeLabel(t, 'logCause', data.cause) })
        : '';
    case 'team-invitation-answered':
      if (typeof data.accepted !== 'boolean') return '';
      return data.accepted
        ? t('event-log:details.invitationAccepted')
        : t('event-log:details.invitationDeclined');
    case 'task-created': {
      const name = typeof data.name === 'string' ? data.name : '';
      const type = typeof data.type === 'string' ? codeLabel(t, 'taskTypes', data.type) : '';
      const width =
        typeof data.sweepWidthM === 'number' ? formatMetres(data.sweepWidthM, language) : '';
      const base = [name, type].filter(Boolean).join(' · ');
      const withWidth = width ? t('event-log:details.taskCreated', { summary: base, width }) : base;
      return data.extendsBeyondSearchArea === true
        ? `${withWidth} · ${t('event-log:details.beyondSearchArea')}`
        : withWidth;
    }
    case 'task-changed': {
      const changed = formatChanges(data, t, ['geometry']);
      const geometryChanged =
        data.geometryChanged === true ||
        (Array.isArray(data.changes) &&
          data.changes.some((item) => asRecord(item)?.field === 'geometry'));
      return [changed, geometryChanged ? t('event-log:details.areaChanged') : '']
        .filter(Boolean)
        .join('; ');
    }
    case 'task-assigned':
    case 'assignment-cancelled':
      return typeof data.state === 'string'
        ? t('event-log:details.assignmentState', { state: codeLabel(t, 'state', data.state) })
        : '';
    case 'assignment-answered':
      if (typeof data.accepted !== 'boolean') return '';
      return data.accepted
        ? t('event-log:details.assignmentAccepted')
        : t('event-log:details.assignmentRejected');
    case 'assignment-outcome-reported': {
      if (typeof data.outcome !== 'string') return '';
      const outcome = codeLabel(t, 'taskOutcome', data.outcome);
      return typeof data.coveredPct === 'number'
        ? t('event-log:details.outcomeReportedCoverage', {
            outcome,
            value: formatPercent(data.coveredPct, language, 1),
          })
        : t('event-log:details.outcomeReported', { outcome });
    }
    case 'task-closed':
    case 'task-suspended':
      return typeof data.cause === 'string'
        ? t('event-log:details.taskCause', { cause: codeLabel(t, 'logCause', data.cause) })
        : '';
    case 'alert-raised': {
      // Never read any sensitive report text from data (FR-808, S7-27 AC 2).
      const type = typeof data.type === 'string' ? codeLabel(t, 'type', data.type) : '';
      const level = typeof data.level === 'string' ? codeLabel(t, 'level', data.level) : '';
      if (type && level) return t('event-log:details.alertRaised', { type, level });
      return type || level;
    }
    case 'alert-acknowledged':
    case 'alert-text-added': // the added text is the entry's own text
      return '';
    case 'alert-resolved':
      return typeof data.cause === 'string'
        ? t('event-log:details.alertResolvedCause', { cause: codeLabel(t, 'cause', data.cause) })
        : '';
    case 'broadcast-sent': {
      const scope =
        data.scope === 'all'
          ? t('event-log:details.broadcastScopeAll')
          : data.scope === 'team'
            ? t('event-log:details.broadcastScopeTeam')
            : typeof data.scope === 'string'
              ? data.scope
              : '';
      const count =
        typeof data.recipientCount === 'number'
          ? formatCount(data.recipientCount, language)
          : undefined;
      const template =
        typeof data.templateCode === 'string' && data.templateCode.length > 0
          ? codeLabel(t, 'broadcastTemplates', data.templateCode)
          : undefined;
      if (scope && count !== undefined) {
        return template
          ? t('event-log:details.broadcastSentTemplate', { scope, template, count })
          : t('event-log:details.broadcastSent', { scope, count });
      }
      return [scope, template].filter(Boolean).join(' · ');
    }
    case 'priority-event-received':
      // Never read any sensitive report text from data (FR-808, S7-27 AC 2).
      return typeof data.type === 'string'
        ? t('event-log:details.priorityEventReceived', { type: codeLabel(t, 'type', data.type) })
        : '';
    case 'participation-approved':
    case 'participation-released':
    case 'participation-rejected':
    case 'participation-removed':
    case 'participation-accounted-for':
    case 'team-invitation-sent':
    case 'assignment-assignee-left':
    case 'search-ended':
    case 'subject-photo-changed':
    case 'subject-photo-removed':
    case 'manual-entry':
    case 'correction':
    default:
      return '';
  }
}
