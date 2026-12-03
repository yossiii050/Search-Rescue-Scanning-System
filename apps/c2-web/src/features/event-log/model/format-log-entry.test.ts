import type { LogEntry } from '@sar/contracts';
import { resources } from '@sar/i18n';
import i18next from 'i18next';
import { describe, expect, test } from 'vitest';
import { codeLabel } from '../../../shared/lib/code-label';
import {
  D7_LOG_ENTRY_TYPES,
  V5_LOG_ENTRY_TYPES,
  V6_LOG_ENTRY_TYPES,
  formatLogEntryDetails,
} from './format-log-entry';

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

function entryOf(type: string, data: Record<string, unknown> = {}): LogEntry {
  return {
    entryId: 'e-1',
    incidentId: 'inc-1',
    logSeq: 1,
    serverTime: '2026-11-28T10:00:00Z',
    actor: 'op-1',
    type,
    refs: [],
    data,
  };
}

describe('ICD-004 v0.5 log types (S6-27)', () => {
  test.each(['en', 'he'] as const)(
    'every v0.5 type has a label in %s, in logEntryTypes and type, and the catalog fallback is complete',
    async (lang) => {
      const t = await makeT(lang);
      expect(V5_LOG_ENTRY_TYPES).toHaveLength(21);
      for (const code of V5_LOG_ENTRY_TYPES) {
        expect(codeLabel(t, 'logEntryTypes', code), `${lang} logEntryTypes ${code}`).not.toBe(code);
        expect(codeLabel(t, 'type', code), `${lang} type ${code}`).not.toBe(code);
      }
    },
  );

  test.each(['en', 'he'] as const)(
    'every cause, queue reason and end reason code has text in %s',
    async (lang) => {
      const t = await makeT(lang);
      for (const cause of ['checked-out', 'released', 'removed', 'moved', 'c2', 'search-ended']) {
        expect(codeLabel(t, 'logCause', cause)).not.toBe(cause);
      }
      for (const reason of [
        'unassigned',
        'rejected',
        'assignee-left',
        'partial-outcome',
        'reported',
      ]) {
        expect(codeLabel(t, 'reason', reason)).not.toBe(reason);
      }
      for (const end of [
        'cancelled',
        'assignee-left',
        'task-closed',
        'task-suspended',
        'search-ended',
      ]) {
        expect(codeLabel(t, 'endReason', end)).not.toBe(end);
      }
      for (const state of ['waiting', 'offered', 'accepted', 'rejected', 'reported', 'ended']) {
        expect(codeLabel(t, 'state', state)).not.toBe(state);
      }
      for (const code of [
        'assignee-casual',
        'assignee-invalid',
        'duplicate',
        'not-active',
        'not-offered',
        'not-accepted',
        'outcome-reason-required',
        'not-found',
      ]) {
        expect(codeLabel(t, 'reasonCode', `assignment.${code}`)).not.toBe(`assignment.${code}`);
      }
      expect(codeLabel(t, 'taskTypes', 'area-scan')).not.toBe('area-scan');
    },
  );

  test.each([
    ['participation-approved', {}, ''],
    ['participation-released', {}, ''],
    ['participation-rejected', {}, ''],
    ['participation-removed', {}, ''],
    ['participation-accounted-for', {}, ''],
    [
      'participation-team-changed',
      { changes: [{ field: 'teamId', old: 'team-a', new: 'team-b' }] },
      'teamId: team-a → team-b',
    ],
    ['team-created', { name: 'Alpha' }, 'Alpha'],
    [
      'team-changed',
      { changes: [{ field: 'name', old: 'Alpha', new: 'Bravo' }] },
      'name: Alpha → Bravo',
    ],
    ['team-leader-appointed', { replaced: true }, 'Replaced the former Team Leader'],
    ['team-leader-appointed', { replaced: false }, ''],
    ['team-leader-missing', { cause: 'checked-out' }, 'Cause: Checked out'],
    ['team-invitation-sent', { invitationId: 'i-1' }, ''],
    ['team-invitation-answered', { invitationId: 'i-1', accepted: true }, 'Invitation accepted'],
    ['team-invitation-answered', { invitationId: 'i-1', accepted: false }, 'Invitation declined'],
    [
      'task-created',
      { name: 'Sector A', type: 'area-scan', sweepWidthM: 25, extendsBeyondSearchArea: true },
      'Sector A · Area scan · sweep width 25 m · extends beyond the search area',
    ],
    [
      'task-changed',
      { changes: [{ field: 'name', old: 'A', new: 'B' }, { field: 'geometry' }] },
      'name: A → B; Area changed',
    ],
    ['task-changed', { geometryChanged: true, changes: [] }, 'Area changed'],
    ['task-assigned', { assignmentId: 'a', state: 'offered' }, 'State: Offered'],
    ['assignment-cancelled', { assignmentId: 'a', state: 'ended' }, 'State: Ended'],
    ['assignment-answered', { assignmentId: 'a', accepted: true }, 'Assignment accepted'],
    ['assignment-answered', { assignmentId: 'a', accepted: false }, 'Assignment rejected'],
    [
      'assignment-outcome-reported',
      { assignmentId: 'a', outcome: 'partially-completed', coveredPct: 42 },
      'Outcome: Partially completed · coverage 42.0%',
    ],
    [
      'assignment-outcome-reported',
      { assignmentId: 'a', outcome: 'completed' },
      'Outcome: Completed',
    ],
    ['assignment-assignee-left', { assignmentId: 'a' }, ''],
    ['task-closed', { cause: 'c2' }, 'Cause: By C2'],
    ['task-suspended', { cause: 'search-ended' }, 'Cause: Search ended'],
  ])('formats %s %j as "%s" (English)', async (type, data, expected) => {
    const t = await makeT('en');
    expect(formatLogEntryDetails(entryOf(type, data), t, 'en')).toBe(expected);
  });

  test('every v0.5 type is covered by a formatter case and never throws on empty data', async () => {
    const t = await makeT('en');
    for (const type of V5_LOG_ENTRY_TYPES) {
      expect(() => formatLogEntryDetails(entryOf(type), t, 'en'), type).not.toThrow();
    }
  });

  test('formats a v0.5 entry in Hebrew', async () => {
    const t = await makeT('he');
    expect(
      formatLogEntryDetails(entryOf('task-suspended', { cause: 'search-ended' }), t, 'he'),
    ).toBe('סיבה: החיפוש הסתיים');
    expect(
      formatLogEntryDetails(entryOf('team-invitation-answered', { accepted: false }), t, 'he'),
    ).toBe('ההזמנה נדחתה');
  });

  test('unknown codes are shown as is (AC 3)', async () => {
    const t = await makeT('en');
    expect(codeLabel(t, 'logEntryTypes', 'future-type')).toBe('future-type');
    expect(formatLogEntryDetails(entryOf('task-closed', { cause: 'future-cause' }), t, 'en')).toBe(
      'Cause: future-cause',
    );
    expect(
      formatLogEntryDetails(entryOf('task-assigned', { state: 'future-state' }), t, 'en'),
    ).toBe('State: future-state');
    expect(formatLogEntryDetails(entryOf('future-type', { x: 1 }), t, 'en')).toBe('');
  });
});

describe('ICD-004 v0.6 log types (S7-27)', () => {
  test.each(['en', 'he'] as const)(
    'every v0.6 type has a localised label in %s (AC 1)',
    async (lang) => {
      const t = await makeT(lang);
      expect(V6_LOG_ENTRY_TYPES).toHaveLength(5);
      for (const code of V6_LOG_ENTRY_TYPES) {
        const label = codeLabel(t, 'logEntryTypes', code);
        expect(label, `${lang} logEntryTypes ${code}`).toBeTruthy();
        expect(label, `${lang} logEntryTypes ${code}`).not.toBe(code);
      }
    },
  );

  test.each([
    ['alert-raised', { alertId: 'a-1', type: 'sos', level: 'critical' }, 'SOS · Critical'],
    ['alert-acknowledged', { alertId: 'a-1' }, ''],
    ['alert-resolved', { alertId: 'a-1', cause: 'resolved' }, 'Cause: Resolved'],
    [
      'broadcast-sent',
      {
        broadcastId: 'b-1',
        scope: 'all',
        templateCode: 'search-ended-return',
        recipientCount: 4,
      },
      'All participants · Search ended. Return to the assembly point. · 4 recipients',
    ],
    [
      'broadcast-sent',
      { broadcastId: 'b-2', scope: 'team', recipientCount: 2 },
      'Team · 2 recipients',
    ],
    ['priority-event-received', { eventId: 'e-1', type: 'subject-found' }, 'Event: Subject found'],
  ])('formats %s %j in English (AC 1)', async (type, data, expected) => {
    const t = await makeT('en');
    expect(formatLogEntryDetails(entryOf(type, data), t, 'en')).toBe(expected);
  });

  test('formats v0.6 entries in Hebrew (AC 1)', async () => {
    const t = await makeT('he');
    expect(
      formatLogEntryDetails(
        entryOf('alert-raised', { alertId: 'a-1', type: 'sos', level: 'critical' }),
        t,
        'he',
      ),
    ).toBe('מצוקה (SOS) · קריטי');
    expect(
      formatLogEntryDetails(
        entryOf('alert-resolved', { alertId: 'a-1', cause: 'handled' }),
        t,
        'he',
      ),
    ).toBe('סיבה: טופל');
    expect(
      formatLogEntryDetails(
        entryOf('broadcast-sent', { broadcastId: 'b-1', scope: 'all', recipientCount: 3 }),
        t,
        'he',
      ),
    ).toBe('כל המשתתפים · 3 נמענים');
    expect(
      formatLogEntryDetails(
        entryOf('priority-event-received', { eventId: 'e-1', type: 'critical-finding' }),
        t,
        'he',
      ),
    ).toBe('אירוע: ממצא קריטי');
  });

  test('never leaks subject-found sensitive report text from data (AC 2)', async () => {
    const t = await makeT('en');
    const secret = 'SENSITIVE_SUBJECT_FOUND_DETAILS';
    const eventEntry = entryOf('priority-event-received', {
      eventId: 'e-1',
      type: 'subject-found',
      text: secret,
      reportText: secret,
      note: secret,
    });
    const alertEntry = entryOf('alert-raised', {
      alertId: 'a-1',
      type: 'subject-found',
      level: 'critical',
      text: secret,
      reportText: secret,
    });
    expect(formatLogEntryDetails(eventEntry, t, 'en')).toBe('Event: Subject found');
    expect(formatLogEntryDetails(eventEntry, t, 'en')).not.toContain(secret);
    expect(formatLogEntryDetails(alertEntry, t, 'en')).toBe('Subject found · Critical');
    expect(formatLogEntryDetails(alertEntry, t, 'en')).not.toContain(secret);
  });

  test('every v0.6 type never throws on empty data', async () => {
    const t = await makeT('en');
    for (const type of V6_LOG_ENTRY_TYPES) {
      expect(() => formatLogEntryDetails(entryOf(type), t, 'en'), type).not.toThrow();
    }
  });
});
