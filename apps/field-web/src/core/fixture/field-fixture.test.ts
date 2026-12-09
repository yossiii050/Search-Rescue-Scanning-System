// @vitest-environment node
// The field fixture: its shape, its messages against the contracts, and its geometry against the replay track.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, test } from 'vitest';
import { check } from '../../test/contracts';
import type { LonLat } from '../gateway/field-gateway';
import { demoFixture, replayTracks, teamLeaderFixture } from './demo-fixture';
import { FixtureError, parseFieldFixture } from './field-fixture';

const fixture = demoFixture();
const stamp = (message: object, seq: number) => ({
  recipientSeq: seq,
  messageId: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
  createdAt: '2026-12-07T08:00:00.000Z',
  ...message,
});

/** Ray casting on [lon, lat] rings. */
function inside(point: LonLat, ring: readonly LonLat[]): boolean {
  let result = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (
      yi > point[1] !== yj > point[1] &&
      point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi
    )
      result = !result;
  }
  return result;
}

describe('fixtures/field-demo.json', () => {
  test('has the incidents of demo step 4', () => {
    expect(
      fixture.incidents.map((i) => [i.incident.mode, i.incident.acceptingJoins, i.subStatus]),
    ).toEqual([
      ['exercise', true, undefined],
      ['real', false, 'demobilizing'],
    ]);
    expect(fixture.joinAnswer).toBe('joined');
    expect(fixture.user.trustLevel).toBe('trained');
  });

  test('has every scripted event of S8-02', () => {
    expect(fixture.events.map((e) => e.id)).toEqual(
      expect.arrayContaining([
        'assign-team-and-task',
        'field-notification',
        'critical-broadcast',
        'sos-resolved',
        'false-alarm-resolved',
        'check-out-confirmed',
        'participation-removed',
        'unknown-type',
      ]),
    );
    const broadcast = fixture.events.find((e) => e.id === 'critical-broadcast')!.action;
    expect(broadcast).toMatchObject({
      kind: 'downlink',
      message: { requiresAck: true, payload: { templateCode: 'search-ended-return' } },
    });
  });

  test('every scripted downlink message is valid, except the unknown type (OQ-061)', () => {
    fixture.events.forEach((event, i) => {
      if (event.action.kind !== 'downlink') return;
      const message = stamp(event.action.message, i + 1);
      if (event.id === 'unknown-type') {
        expect(check('DownlinkMessage', message)).not.toEqual([]);
        expect(check('DownlinkMessageCommon', message)).toEqual([]);
      } else expect(check('DownlinkMessage', message), event.id).toEqual([]);
    });
  });

  test('the replayed walk lies inside the task area and the search area', () => {
    const assign = fixture.events.find((e) => e.action.kind === 'assign')!.action;
    if (assign.kind !== 'assign') throw new Error('no assignment');
    const task = assign.assignment.geometry.coordinates[0]!;
    const search = fixture.incidents[0]!.searchArea.coordinates[0]!;
    expect(task[0]).toEqual(task.at(-1));
    for (const fix of replayTracks[fixture.track]!.fixes) {
      expect(inside([fix.lon, fix.lat], task)).toBe(true);
      expect(inside([fix.lon, fix.lat], search)).toBe(true);
    }
  });

  test('the replay tracks follow tools/field-tracks/track.schema.json', () => {
    const schema = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL('../../../../../tools/field-tracks/track.schema.json', import.meta.url),
        ),
        'utf8',
      ),
    ) as object;
    const validate = new Ajv2020({ strict: false }).compile(schema);
    for (const [name, track] of Object.entries(replayTracks))
      expect(validate(track), name).toBe(true);
  });
});

describe('fixtures/field-team-leader.json (S9-12a)', () => {
  const leader = teamLeaderFixture();
  const alertsOf = (state: string) =>
    leader.events.filter(
      (e) =>
        e.trigger.on === 'join' &&
        e.action.kind === 'downlink' &&
        e.action.message.type === 'alert' &&
        (e.action.message.payload as { state: string }).state === state,
    );

  test('makes the user the leader of a team with a task', () => {
    const assign = leader.events.find((e) => e.id === 'assign-team-as-leader')!;
    expect(assign.trigger).toMatchObject({ on: 'join' });
    expect(assign.action).toMatchObject({ kind: 'assign', team: { isLeader: true } });
  });

  test('sends an open unacknowledged SOS, an acknowledged open copy, and a resolved copy after the join', () => {
    expect(
      alertsOf('open').map((e) => e.action.kind === 'downlink' && e.action.message.payload),
    ).toEqual([
      expect.objectContaining({ type: 'sos', level: 'critical', isAcknowledged: false }),
      expect.objectContaining({ level: 'critical', isAcknowledged: true }),
    ]);
    expect(alertsOf('resolved')).toHaveLength(1);
    expect(leader.events.map((e) => e.id)).toEqual(
      expect.arrayContaining([
        'team-alert-sos-acknowledged',
        'team-alert-sos-resolved',
        'team-alert-lost-contact',
        'team-alert-unknown-type',
        'check-out-confirmed',
        'participation-removed',
        'incident-disconnect',
      ]),
    );
  });

  test('every scripted downlink message is a valid DownlinkMessage (AlertPayload)', () => {
    leader.events.forEach((event, i) => {
      if (event.action.kind !== 'downlink') return;
      expect(check('DownlinkMessage', stamp(event.action.message, i + 1)), event.id).toEqual([]);
    });
  });

  test('the alert positions lie inside the search area', () => {
    const search = leader.incidents[0]!.searchArea.coordinates[0]!;
    for (const event of leader.events) {
      if (event.action.kind !== 'downlink' || event.action.message.type !== 'alert') continue;
      const position = (event.action.message.payload as { position?: { lon: number; lat: number } })
        .position;
      if (position) expect(inside([position.lon, position.lat], search), event.id).toBe(true);
    }
  });
});

describe('parseFieldFixture', () => {
  test('accepts the demo fixture', () => {
    const raw = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('../../../fixtures/field-demo.json', import.meta.url)),
        'utf8',
      ),
    ) as unknown;
    expect(parseFieldFixture(raw)).toEqual(fixture);
  });

  test('lists what is wrong with a broken fixture', () => {
    const broken = {
      ...fixture,
      joinAnswer: 'maybe',
      events: [
        { id: 'a', trigger: { on: 'later' }, action: { kind: 'downlink', message: {} } },
        { id: 'a', trigger: { on: 'manual' }, action: { kind: 'explode' } },
      ],
    };
    expect(() => parseFieldFixture(broken)).toThrow(FixtureError);
    try {
      parseFieldFixture(broken);
    } catch (error) {
      expect((error as FixtureError).issues).toEqual([
        '/joinAnswer: must be joined, pending-approval, or awaiting-team',
        '/events/0/trigger: unknown trigger',
        '/events/0/action/message: needs type and requiresAck',
        '/events/1/id: must be a unique string',
        '/events/1/action: unknown kind',
      ]);
    }
    expect(() => parseFieldFixture([])).toThrow(FixtureError);
  });
});
