import type { AnyDownlinkMessage } from '../gateway/field-gateway';
import type { TeamAlertCopy, TeamAlertsSnapshot } from '../types';

/*
 * Team Leader alert copies (downlink `alert`, ICD-001 §4.2 `AlertPayload`, ADR-0025 rule 13; S9-12 core part of
 * docs/design/team-leader-field-actions.md §4.2). The server sends a new copy when the alert is acknowledged or
 * resolved, so the latest copy per `alertId` (highest `recipientSeq`) is the alert's state as the C2 sees it.
 */

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isTime = (v: unknown): v is string => isText(v) && Number.isFinite(Date.parse(v));
const inRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/**
 * The copy carried by a downlink `alert` message, or null when the payload does not have the contract's required
 * fields (`AlertPayload` of `contracts/schemas/downlink.schema.json`). A copy without a valid position keeps the
 * rest; the message's sequence is acknowledged either way (it never stalls the downlink).
 */
export function alertCopyOf(message: AnyDownlinkMessage): TeamAlertCopy | null {
  if (message.type !== 'alert') return null;
  const p: unknown = message.payload;
  if (!isObject(p)) return null;
  const { alertId, type, level, state, isAcknowledged, raisedAt } = p;
  if (!isText(alertId) || !isText(type) || !isText(level) || !isText(state)) return null;
  if (typeof isAcknowledged !== 'boolean' || !isTime(raisedAt)) return null;
  const position = p['position'];
  const concerns = p['concernsParticipationId'];
  return {
    alertId,
    type,
    level,
    state,
    isOpen: state !== 'resolved',
    isAcknowledged,
    concernsParticipationId: isText(concerns) ? concerns : null,
    position:
      isObject(position) && inRange(position['lon'], -180, 180) && inRange(position['lat'], -90, 90)
        ? {
            lonLat: [position['lon'], position['lat']],
            accuracyM: inRange(position['horizontalAccuracyM'], 0, Number.MAX_VALUE)
              ? position['horizontalAccuracyM']
              : null,
          }
        : null,
    raisedAt,
    updatedAt: message.createdAt,
    recipientSeq: message.recipientSeq,
  };
}

/** What a new copy changes for the user: a toast shows for a new alert or a change of state or acknowledgement. */
export function isVisibleChange(previous: TeamAlertCopy | undefined, next: TeamAlertCopy): boolean {
  return (
    previous === undefined ||
    previous.state !== next.state ||
    previous.isAcknowledged !== next.isAcknowledged
  );
}

const newestFirst = (a: TeamAlertCopy, b: TeamAlertCopy) =>
  Date.parse(b.raisedAt) - Date.parse(a.raisedAt) || b.recipientSeq - a.recipientSeq;

const EMPTY_TEAM_ALERTS: TeamAlertsSnapshot = { items: [], open: [], openCritical: [] };

export function teamAlertsSnapshot(copies: Iterable<TeamAlertCopy>): TeamAlertsSnapshot {
  const all = [...copies];
  if (all.length === 0) return EMPTY_TEAM_ALERTS;
  const open = all.filter((c) => c.isOpen).sort(newestFirst);
  const resolved = all.filter((c) => !c.isOpen).sort(newestFirst);
  return {
    items: [...open, ...resolved],
    open,
    openCritical: open.filter((c) => c.level === 'critical'),
  };
}
