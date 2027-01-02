/**
 * The codes the field app shows, grouped by their key in the `field-codes` namespace of `packages/i18n`
 * (`field-codes:<group>.<code>`, for example `field-codes:participationState.scanning`). Every code listed here
 * has a text in every language (test: codes.test.ts). Backend catalogs are open: a code that is not listed is
 * shown with the group's `unknown` text.
 */

/** FR-307 participation states (ICD-004 §1.5). */
export const PARTICIPATION_STATES = [
  'pending-approval',
  'awaiting-team',
  'joined',
  'scanning',
  'paused',
  'checked-out',
  'removed',
  'rejected',
] as const;
export type ParticipationState = (typeof PARTICIPATION_STATES)[number];

/** What the device is doing with location right now (FR-515 AC 4), derived by the core. */
export const COLLECTION_STATES = ['not-collecting', 'scanning', 'paused', 'safety'] as const;
export type CollectionState = (typeof COLLECTION_STATES)[number];

/** `Downlink.collection.mode` (ICD-001 §4.1). */
export const COLLECTION_MODES = ['scanning', 'safety', 'stop'] as const;
export type CollectionMode = (typeof COLLECTION_MODES)[number];

/**
 * State of the location source (S8-03 fills it from the browser; the fixture feed reports `ok`). `timeout`: no fix
 * arrived in time (the browser's `TIMEOUT`); the source keeps trying.
 */
const LOCATION_STATUSES = [
  'off',
  'waiting-for-fix',
  'ok',
  'denied',
  'unavailable',
  'timeout',
] as const;
export type LocationStatus = (typeof LOCATION_STATUSES)[number];

/** ICD-001 §4.2 downlink types, plus `unknown` for a type this client does not know (OQ-061). */
const DOWNLINK_TYPES = [
  'critical-broadcast',
  'incident-disconnect',
  'participation-removed',
  'user-blocked',
  'purge-incident-data',
  'check-out-confirmed',
  'priority-event-resolved',
  'alert',
  'field-notification',
  'unknown',
] as const;

/** ICD-004 §1.20 `field-notification` codes (open catalog), plus `unknown`. */
const FIELD_NOTIFICATION_CODES = [
  'team-invitation',
  'team-invitation-declined',
  'team-changed',
  'participation-released',
  'assignment-offered',
  'assignment-ended',
  'task-part-assigned',
  'task-part-removed',
  'task-closed',
  'task-suspended',
  'team-without-leader',
  'unknown',
] as const;

/** ICD-004 §1.19 broadcast template codes. A broadcast with another code shows its `text`. */
export const BROADCAST_TEMPLATE_CODES = [
  'search-ended-return',
  'stop-and-hold-position',
  'return-to-assembly-point',
] as const;

/** ICD-001 §3.1 priority event types. */
export const PRIORITY_EVENT_TYPES = [
  'sos',
  'subject-found',
  'critical-finding',
  'battery-critical',
  'check-out',
  'false-alarm-cancel',
] as const;
export type PriorityEventType = (typeof PRIORITY_EVENT_TYPES)[number];

/** The one-tap critical actions of FR-806. */
export const CRITICAL_ACTION_TYPES = ['sos', 'subject-found', 'critical-finding'] as const;
export type CriticalActionType = (typeof CRITICAL_ACTION_TYPES)[number];

/** Delivery of a priority event (FR-508 AC 3), plus the states the field shows after delivery. */
const PRIORITY_DELIVERY_STATES = [
  'pending',
  'delivered',
  'failed',
  'resolved',
  'cancelled',
] as const;
export type PriorityDelivery = 'pending' | 'delivered' | 'failed';

/** Where a text of an event is (FR-806 AC 3): `held` on the phone only when it could not be sent. */
const DETAILS_DELIVERY_STATES = ['held', 'pending', 'sent'] as const;
export type DetailsDelivery = (typeof DETAILS_DELIVERY_STATES)[number];

/** `priority-event-resolved` `cause` values the field can receive (ICD-004 §1.18 alert resolution causes). */
const RESOLUTION_CAUSES = [
  'resolved',
  'verified',
  'rejected',
  'false-alarm',
  'handled',
  'auto-cleared',
  'incident-closed',
  'checked-out',
  'released',
  'removed',
  'unknown',
] as const;

/** FR-317 AC 2 task outcomes of a check-out. */
export const TASK_OUTCOMES = ['completed', 'partially-completed', 'not-completed'] as const;
export type TaskOutcome = (typeof TASK_OUTCOMES)[number];

const TRUST_LEVELS = ['casual', 'trained', 'tl-qualified'] as const;
const QUALIFICATIONS = [
  'medical',
  'trained',
  'firearm-licence',
  'mountain-rescue',
  'tl-qualified',
  'unknown',
] as const;
const INCIDENT_MODES = ['exercise', 'real'] as const;
const INCIDENT_TYPES = ['adult', 'child', 'elderly-dementia', 'other'] as const;
const ASSIGNMENT_STATES = [
  'offered',
  'accepted',
  'in-progress',
  'reported',
  'ended',
  'unknown',
] as const;

/** ICD-004 §1.18 alert types a Team Leader copy may carry (open catalog, OQ-061), plus `unknown`. */
export const ALERT_TYPES = [
  'sos',
  'subject-found',
  'critical-finding',
  'lost-contact',
  'battery-critical',
  'unknown',
] as const;

/** ICD-004 §1.18 alert levels, plus `unknown`. */
export const ALERT_LEVELS = ['critical', 'warning', 'info', 'unknown'] as const;

/** Alert states of a Team Leader copy (ICD-001 §4.2 `AlertPayload.state`), plus `unknown`. */
export const ALERT_STATES = ['open', 'resolved', 'unknown'] as const;

/**
 * Reason codes the field can show: ICD-001 §2.5 (report rejections) and §2.6 (whole request; the authorization
 * codes as ICD-005 §1.9 renamed them), ICD-004 §1.4 and
 * §1.21 (join, state change), and the core's own command rejections (`command.*`, `network.*`, `join.*`).
 */
const REASON_CODES = [
  'report.outside-collection-window',
  'report.after-participation-end',
  'report.after-incident-close',
  'report.invalid-coordinates',
  'report.future-time',
  'batch.schema-invalid',
  'batch.mixed-participation',
  'batch.too-large',
  'batch.id-conflict',
  'assignment.not-found',
  'assignment.not-accepted',
  'assignment.outcome-reason-required',
  'auth.unauthenticated',
  'auth.capability-missing',
  'auth.user-blocked',
  'participation.not-owned',
  'participation.ended',
  'participation.not-found',
  'participation.already-active',
  'participation.rejoin-not-allowed',
  'participation.transition-not-allowed',
  'participation.team-required',
  'participation.terminal',
  'team-invitation.not-found',
  'team.member-of-other-team',
  'user.blocked',
  'incident.access-revoked',
  'incident.not-found',
  'incident.not-open',
  'incident.not-accepting-joins',
  'concurrency.version-conflict',
  'rate.limited',
  'event.schema-invalid',
  'event.id-conflict',
  'downlink.ack-invalid',
  'network.unavailable',
  'server.unavailable',
  'join.data-notice-required',
  'session.check-out-first',
  'session.revoked',
  'sound.unavailable',
  'command.not-allowed',
  'command.capability-missing',
  'unknown',
] as const;

/** Every group of `field-codes` and its codes, for the completeness test and for the UI's lookups. */
/** FR-511 communication status of a team member on the roster. */
const COMM_STATUSES = [
  'ok',
  'no-comms',
  'lost-contact',
  'probably-battery-depleted',
  'unknown',
] as const;

export const FIELD_CODE_CATALOG = {
  participationState: PARTICIPATION_STATES,
  collectionState: COLLECTION_STATES,
  collectionMode: COLLECTION_MODES,
  locationStatus: LOCATION_STATUSES,
  downlinkType: DOWNLINK_TYPES,
  fieldNotification: FIELD_NOTIFICATION_CODES,
  broadcastTemplate: BROADCAST_TEMPLATE_CODES,
  priorityEventType: PRIORITY_EVENT_TYPES,
  priorityDelivery: PRIORITY_DELIVERY_STATES,
  detailsDelivery: DETAILS_DELIVERY_STATES,
  resolutionCause: RESOLUTION_CAUSES,
  taskOutcome: TASK_OUTCOMES,
  trustLevel: TRUST_LEVELS,
  qualification: QUALIFICATIONS,
  incidentMode: INCIDENT_MODES,
  incidentType: INCIDENT_TYPES,
  assignmentState: ASSIGNMENT_STATES,
  alertType: ALERT_TYPES,
  alertLevel: ALERT_LEVELS,
  alertState: ALERT_STATES,
  commStatus: COMM_STATUSES,
  reasonCode: REASON_CODES,
} as const satisfies Record<string, readonly string[]>;

export type FieldCodeGroup = keyof typeof FIELD_CODE_CATALOG;

/**
 * The `field-codes` key of a code: the code itself when the group knows it, else the group's `unknown` key
 * (open catalogs, OQ-061). Groups without `unknown` (closed catalogs) return the code as is.
 */
export function fieldCodeKey(group: FieldCodeGroup, code: string): string {
  const known = FIELD_CODE_CATALOG[group] as readonly string[];
  const value = known.includes(code) || !known.includes('unknown') ? code : 'unknown';
  return `field-codes:${group}.${value}`;
}
