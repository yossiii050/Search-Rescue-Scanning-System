import type {
  FieldIncident,
  FieldParticipationView,
  GeoPolygon,
  SearchAreaShape,
} from '../gateway/field-gateway';

/*
 * The field fixture (`apps/field-web/fixtures/field-demo.json`): the server side of the desk demo that the
 * `LoopbackFieldGateway` plays (sprint-08.md §5 steps 3 to 13). Its data parts use the contract and §1.21 shapes;
 * its script lists the events the server would cause, each with a trigger. Every event can also be fired by hand
 * from the developer panel.
 */

interface FixtureUser {
  readonly userId: string;
  readonly displayName: string;
  /** `casual`, `trained`, `tl-qualified` (ICD-005). */
  readonly trustLevel: string;
  /** Non-sensitive qualification codes only (§1.21 rule 1). */
  readonly qualifications: readonly string[];
  /** ADR-0013 capabilities of the user (`/v1/me` in S8-06). */
  readonly capabilities: readonly string[];
}

interface FixtureConfig {
  readonly configVersion: number;
  readonly samplingIntervalSec: number;
  readonly uploadIntervalSec: number;
  readonly lowAccuracyThresholdM: number;
  readonly lowBatteryPct: number;
  readonly criticalBatteryPct: number;
}

interface FixtureIncident {
  readonly incident: Omit<FieldIncident, 'myParticipation'>;
  /** `demobilizing` or absent. */
  readonly subStatus?: string;
  readonly searchArea: GeoPolygon;
  readonly searchAreaShape?: SearchAreaShape;
}

/** What starts an event: by hand only, or a delay after something the client did. */
type FixtureTrigger =
  | { readonly on: 'manual' }
  | { readonly on: 'join' | 'scan-start'; readonly delayMs: number }
  | { readonly on: 'priority-event'; readonly eventType: string; readonly delayMs: number };

/** A downlink message as the fixture writes it: the loopback adds `recipientSeq`, `messageId`, `createdAt`. */
interface FixtureDownlinkMessage {
  readonly type: string;
  readonly requiresAck: boolean;
  readonly payload?: Readonly<Record<string, unknown>>;
}

export type FixtureAction =
  /** Enqueue a downlink message for the participation. */
  | { readonly kind: 'downlink'; readonly message: FixtureDownlinkMessage }
  /** Put the participation in a team and give it a task (the §1.21 view changes; a field notification follows). */
  | {
      readonly kind: 'assign';
      readonly team: NonNullable<FieldParticipationView['team']>;
      readonly assignment: NonNullable<FieldParticipationView['assignment']>;
      readonly notificationCode: string;
    }
  /** Approve a pending join request (`pending-approval` or `awaiting-team` to `joined`). */
  | { readonly kind: 'approve' }
  /** Resolve the latest open critical event (`priority-event-resolved`, FR-808). */
  | { readonly kind: 'resolve-open-event'; readonly cause: string }
  /** Resolve the event a `false-alarm-cancel` cancels (FR-807 AC 2). */
  | { readonly kind: 'resolve-cancelled-event'; readonly cause: string }
  /** End the participation and enqueue `check-out-confirmed` (ICD-004 §1.21 rule 6). */
  | { readonly kind: 'confirm-check-out' }
  /** Remove the participation (FR-319): `participation-removed`, purge, no further field data. */
  | { readonly kind: 'remove-participation' }
  /** Incident-wide disconnect (FR-1008): `incident-disconnect`, safety tracking until check-out. */
  | { readonly kind: 'disconnect-incident' };

export interface FixtureEvent {
  /** Stable id: the developer panel and the tests trigger events by it. */
  readonly id: string;
  readonly trigger: FixtureTrigger;
  readonly action: FixtureAction;
}

export interface FieldFixture {
  readonly formatVersion: 1;
  readonly name: string;
  readonly user: FixtureUser;
  /** The state a join request gets (§1.21 rule 2): `joined` for Trained, `pending-approval` for Casual. */
  readonly joinAnswer: 'joined' | 'pending-approval' | 'awaiting-team';
  readonly config: FixtureConfig;
  /** ICD-001 §2.5 `report.future-time` tolerance (telemetry default 60 s). */
  readonly clockSkewThresholdSec: number;
  readonly incidents: readonly FixtureIncident[];
  /** File name (without `.json`) of the replay track under `fixtures/tracks/` for the desk-demo location feed. */
  readonly track: string;
  readonly events: readonly FixtureEvent[];
}

/** A fixture that does not have the shape above. */
export class FixtureError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`invalid field fixture:\n  ${issues.join('\n  ')}`);
    this.name = 'FixtureError';
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const ACTION_KINDS = new Set([
  'downlink',
  'assign',
  'approve',
  'resolve-open-event',
  'resolve-cancelled-event',
  'confirm-check-out',
  'remove-participation',
  'disconnect-incident',
]);

/**
 * Checks the shape of a field fixture and returns it typed. The data parts are checked against the contracts in
 * the tests (`field-fixture.test.ts`); this check stays small because it ships with the app.
 */
export function parseFieldFixture(data: unknown): FieldFixture {
  const issues: string[] = [];
  const need = (ok: boolean, issue: string) => {
    if (!ok) issues.push(issue);
  };
  if (!isObject(data)) throw new FixtureError(['/: must be an object']);
  need(data['formatVersion'] === 1, '/formatVersion: must be 1');
  need(typeof data['name'] === 'string', '/name: must be a string');
  const user = data['user'];
  need(
    isObject(user) &&
      typeof user['userId'] === 'string' &&
      typeof user['displayName'] === 'string' &&
      typeof user['trustLevel'] === 'string' &&
      Array.isArray(user['qualifications']) &&
      Array.isArray(user['capabilities']),
    '/user: needs userId, displayName, trustLevel, qualifications[], capabilities[]',
  );
  need(
    ['joined', 'pending-approval', 'awaiting-team'].includes(data['joinAnswer'] as string),
    '/joinAnswer: must be joined, pending-approval, or awaiting-team',
  );
  const config = data['config'];
  need(
    isObject(config) &&
      [
        'configVersion',
        'samplingIntervalSec',
        'uploadIntervalSec',
        'lowAccuracyThresholdM',
        'lowBatteryPct',
        'criticalBatteryPct',
      ].every((k) => typeof config[k] === 'number'),
    '/config: needs every numeric field of FixtureConfig',
  );
  need(
    typeof data['clockSkewThresholdSec'] === 'number',
    '/clockSkewThresholdSec: must be a number',
  );
  need(typeof data['track'] === 'string', '/track: must be a string');
  const incidents = data['incidents'];
  if (Array.isArray(incidents)) {
    incidents.forEach((entry, i) => {
      const incident = isObject(entry) ? entry['incident'] : undefined;
      need(
        isObject(incident) &&
          typeof incident['incidentId'] === 'string' &&
          typeof incident['acceptingJoins'] === 'boolean',
        `/incidents/${i}/incident: needs incidentId and acceptingJoins`,
      );
      need(
        isObject(entry) &&
          isObject(entry['searchArea']) &&
          entry['searchArea']['type'] === 'Polygon',
        `/incidents/${i}/searchArea: must be a GeoJSON Polygon`,
      );
    });
  } else issues.push('/incidents: must be an array');
  const events = data['events'];
  const ids = new Set<string>();
  if (Array.isArray(events)) {
    events.forEach((event, i) => {
      if (!isObject(event)) return issues.push(`/events/${i}: must be an object`);
      const id = event['id'];
      need(typeof id === 'string' && !ids.has(id), `/events/${i}/id: must be a unique string`);
      if (typeof id === 'string') ids.add(id);
      const trigger = event['trigger'];
      need(
        isObject(trigger) &&
          (trigger['on'] === 'manual' ||
            (['join', 'scan-start', 'priority-event'].includes(trigger['on'] as string) &&
              typeof trigger['delayMs'] === 'number' &&
              (trigger['on'] !== 'priority-event' || typeof trigger['eventType'] === 'string'))),
        `/events/${i}/trigger: unknown trigger`,
      );
      const action = event['action'];
      need(
        isObject(action) && ACTION_KINDS.has(action['kind'] as string),
        `/events/${i}/action: unknown kind`,
      );
      if (isObject(action) && action['kind'] === 'downlink') {
        const message = action['message'];
        need(
          isObject(message) &&
            typeof message['type'] === 'string' &&
            typeof message['requiresAck'] === 'boolean',
          `/events/${i}/action/message: needs type and requiresAck`,
        );
      }
    });
  } else issues.push('/events: must be an array');
  if (issues.length > 0) throw new FixtureError(issues);
  return data as unknown as FieldFixture;
}
