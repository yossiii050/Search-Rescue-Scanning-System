// Sprint 7 recorded scenario "alerts" (ICD-002 section 6, S7-02): a C2 feed that exercises every
// alert path without a backend. Built on top of a small generated fixture (positions, comm status),
// with fixed identifiers and offsets so the result is byte-identical for the same options.

import type {
  Alert,
  AnyLiveMessage,
  Broadcast,
  FixtureMessage,
  MockFixture,
  ParticipantSummary,
  Team,
} from '@sar/contracts';
import { generateFixture } from './generator.js';
import { DEFAULT_OPTIONS, formatStrictTime, parseStrictTimeMs } from './options.js';

export interface AlertsScenarioOptions {
  seed?: string;
  startTime?: string;
}

const id = (kind: number, n: number): string =>
  `a7000000-0000-4000-8000-${String(kind).padStart(4, '0')}${String(n).padStart(8, '0')}`;
const ALERT_ID = (n: number) => id(1, n);
const EVENT_ID = (n: number) => id(2, n);
const TEAM_ID = id(3, 1);
const BROADCAST_ID = (n: number) => id(4, n);
const MESSAGE_ID = (n: number) => id(5, n);

/** One entry of the demo-step table in `samples/alerts.README.md`. */
export const ALERTS_SCENARIO_STEPS: readonly { offsetMs: number; type: string; step: string }[] = [
  {
    offsetMs: 2000,
    type: 'alert.upserted.v1',
    step: '1. Critical SOS, first of three within one second (queue order by raisedAt)',
  },
  {
    offsetMs: 2100,
    type: 'alerts.summary-changed.v1',
    step: '1. Cross-incident hint after a Critical alert was raised',
  },
  { offsetMs: 2400, type: 'alert.upserted.v1', step: '1. Critical finding, second of three' },
  {
    offsetMs: 2800,
    type: 'alert.upserted.v1',
    step: '1. Subject found (authorized users only), third of three',
  },
  {
    offsetMs: 6000,
    type: 'alert.upserted.v1',
    step: '2. SOS acknowledged by another operator (takeover closes, searcher stays In distress)',
  },
  { offsetMs: 6100, type: 'alerts.summary-changed.v1', step: '2. Hint after the acknowledgement' },
  {
    offsetMs: 10000,
    type: 'alert.upserted.v1',
    step: '3. SOS resolved by a commander with a note (In distress ends)',
  },
  {
    offsetMs: 14000,
    type: 'alert.upserted.v1',
    step: '4. Subject found verified (the C2 then prompts to resolve the subject)',
  },
  { offsetMs: 16000, type: 'alert.upserted.v1', step: '5. Critical finding marked handled' },
  { offsetMs: 18000, type: 'alert.upserted.v1', step: '6. Warning: lost contact raised' },
  {
    offsetMs: 20000,
    type: 'alert.upserted.v1',
    step: '7. Info toast: participant joined (created resolved)',
  },
  {
    offsetMs: 21000,
    type: 'alert.upserted.v1',
    step: '7. Info toast: task outcome reported (created resolved)',
  },
  {
    offsetMs: 24000,
    type: 'alert.upserted.v1',
    step: '8. Snapshot SOS cancelled by the sender (false alarm)',
  },
  {
    offsetMs: 26000,
    type: 'alert.upserted.v1',
    step: '6. Warning: lost contact clears by itself (auto-cleared)',
  },
  {
    offsetMs: 30000,
    type: 'broadcast.upserted.v1',
    step: '9. Critical broadcast sent: every recipient pending',
  },
  { offsetMs: 32000, type: 'broadcast.upserted.v1', step: '9. Two recipients delivered' },
  {
    offsetMs: 36000,
    type: 'broadcast.upserted.v1',
    step: '9. One recipient acknowledged, one delivered, one pending',
  },
  { offsetMs: 40000, type: 'broadcast.upserted.v1', step: '9. All recipients acknowledged' },
  {
    offsetMs: 40100,
    type: 'alerts.summary-changed.v1',
    step: '10. Hint: the other-incidents indicator reloads the summary',
  },
];

/** Build the deterministic "alerts" MockFixture (Sprint 7, S7-02). */
export function generateAlertsFixture(options: AlertsScenarioOptions = {}): MockFixture {
  const seed = options.seed ?? 'alerts-scenario';
  const startTime = options.startTime ?? DEFAULT_OPTIONS.startTime;
  const startMs = parseStrictTimeMs(startTime);
  const at = (offsetMs: number): string => formatStrictTime(startMs + offsetMs);

  const base = generateFixture(
    { count: 4, durationMin: 2, seed, startTime },
    { enforceDemoRange: false },
  );
  const incidentId = base.incidentId;
  const ops = base.snapshots.operations;
  const [commander, leader, memberA, memberB] = ops.participants as [
    ParticipantSummary,
    ParticipantSummary,
    ParticipantSummary,
    ParticipantSummary,
  ];
  const position = (p: ParticipantSummary) => {
    const found = base.snapshots.telemetry.participants.find(
      (item) => item.participationId === p.participationId,
    );
    const pos = found?.position;
    return pos
      ? { lat: pos.lat, lon: pos.lon, horizontalAccuracyM: 8 }
      : {
          lat: ops.incident.primaryReferencePoint.lat,
          lon: ops.incident.primaryReferencePoint.lon,
        };
  };

  const team: Team = {
    teamId: TEAM_ID,
    incidentId,
    name: 'Alpha',
    leaderParticipationId: leader.participationId,
    supervisionMode: 'team-leader',
    invitations: [],
    createdAt: at(-600_000),
    version: 1,
  };

  const alert = (n: number, fields: Partial<Alert> & Pick<Alert, 'type' | 'level'>): Alert => ({
    alertId: ALERT_ID(n),
    incidentId,
    state: 'open',
    raisedAt: at(0),
    data: {},
    version: 1,
    ...fields,
  });

  // Snapshot content: one acknowledged open SOS, two open Warnings, one Info resolved recently.
  const snapshotSos = alert(1, {
    type: 'sos',
    level: 'critical',
    participationId: memberA.participationId,
    teamId: TEAM_ID,
    position: position(memberA),
    sourceEventId: EVENT_ID(1),
    text: 'Twisted ankle, cannot walk',
    data: { batteryPct: 61 },
    raisedAt: at(-120_000),
    acknowledgement: { by: 'operator-1', at: at(-110_000) },
    version: 2,
  });
  const snapshotWarningBattery = alert(2, {
    type: 'battery-critical',
    level: 'warning',
    participationId: leader.participationId,
    teamId: TEAM_ID,
    sourceEventId: EVENT_ID(2),
    data: { batteryPct: 9 },
    raisedAt: at(-90_000),
  });
  const snapshotWarningLowJoin = alert(3, {
    type: 'low-battery-at-join',
    level: 'warning',
    participationId: memberB.participationId,
    data: { batteryPct: 14 },
    raisedAt: at(-300_000),
  });
  const snapshotInfo = alert(4, {
    type: 'participant-joined',
    level: 'info',
    state: 'resolved',
    participationId: memberB.participationId,
    raisedAt: at(-240_000),
    resolution: { cause: 'info', at: at(-240_000) },
  });
  const earlierBroadcast: Broadcast = {
    broadcastId: BROADCAST_ID(1),
    incidentId,
    scope: { kind: 'all' },
    templateCode: 'stop-and-hold-position',
    text: 'Stop and hold your position.',
    createdAt: at(-200_000),
    createdBy: 'commander-1',
    recipients: [leader, memberA, memberB].map((p, n) => ({
      participationId: p.participationId,
      messageId: MESSAGE_ID(n + 1),
      status: n === 0 ? 'acknowledged' : 'delivered',
      deliveredAt: at(-199_000),
      ...(n === 0 ? { acknowledgedAt: at(-190_000) } : {}),
    })),
    version: 4,
  };

  const participants = ops.participants.map((p, n): ParticipantSummary => {
    const withTeam = n >= 1 ? { teamId: TEAM_ID } : {};
    return { ...p, ...withTeam, appointments: n === 0 ? ['incident-commander'] : [] };
  });
  ops.participants = participants;
  ops.incident = { ...ops.incident, openedAt: at(-1_800_000) };
  ops.teams = [team];
  ops.alerts = [snapshotSos, snapshotWarningBattery, snapshotWarningLowJoin, snapshotInfo];
  ops.broadcasts = [earlierBroadcast];

  // Live messages.
  let seq = ops.asOfSeq;
  const live: FixtureMessage[] = [];
  const operations = (offsetMs: number, type: string, data: unknown): void => {
    seq += 1;
    live.push({
      offsetMs,
      message: {
        type,
        incidentId,
        stream: 'operations',
        seq,
        time: at(offsetMs),
        data,
      } as AnyLiveMessage,
    });
  };
  const hint = (offsetMs: number): void => {
    live.push({
      offsetMs,
      message: {
        type: 'alerts.summary-changed.v1',
        incidentId,
        stream: 'control',
        time: at(offsetMs),
        data: { incidentId },
      } as AnyLiveMessage,
    });
  };
  const upsert = (offsetMs: number, a: Alert): void => operations(offsetMs, 'alert.upserted.v1', a);

  const sos = alert(10, {
    type: 'sos',
    level: 'critical',
    participationId: memberB.participationId,
    teamId: TEAM_ID,
    position: position(memberB),
    sourceEventId: EVENT_ID(10),
    data: { batteryPct: 48 },
    raisedAt: at(2000),
  });
  const finding = alert(11, {
    type: 'critical-finding',
    level: 'critical',
    participationId: leader.participationId,
    teamId: TEAM_ID,
    position: position(leader),
    sourceEventId: EVENT_ID(11),
    text: 'Backpack near the dry stream bed',
    raisedAt: at(2400),
  });
  const found = alert(12, {
    type: 'subject-found',
    level: 'critical',
    participationId: leader.participationId,
    teamId: TEAM_ID,
    position: position(leader),
    sourceEventId: EVENT_ID(12),
    hasReportText: true,
    raisedAt: at(2800),
  });
  upsert(2000, sos);
  hint(2100);
  upsert(2400, finding);
  upsert(2800, found);
  const sosAck: Alert = {
    ...sos,
    acknowledgement: { by: 'operator-2', at: at(6000) },
    version: 2,
  };
  upsert(6000, sosAck);
  hint(6100);
  upsert(10000, {
    ...sosAck,
    state: 'resolved',
    version: 3,
    resolution: {
      cause: 'resolved',
      by: 'commander-1',
      at: at(10000),
      note: 'Medic reached the searcher and evacuated them.',
    },
  });
  upsert(14000, {
    ...found,
    state: 'resolved',
    acknowledgement: { by: 'operator-2', at: at(13000) },
    version: 3,
    resolution: { cause: 'verified', by: 'operator-2', at: at(14000) },
  });
  upsert(16000, {
    ...finding,
    state: 'resolved',
    acknowledgement: { by: 'operator-2', at: at(15000) },
    version: 3,
    resolution: { cause: 'handled', by: 'operator-2', at: at(16000), note: 'Item collected.' },
  });
  const lost = alert(13, {
    type: 'lost-contact',
    level: 'warning',
    participationId: memberA.participationId,
    teamId: TEAM_ID,
    position: position(memberA),
    data: { lastDataReceivedAt: at(-30_000), hasPhone: true },
    raisedAt: at(18000),
  });
  upsert(18000, lost);
  upsert(
    20000,
    alert(14, {
      type: 'participant-joined',
      level: 'info',
      state: 'resolved',
      participationId: memberB.participationId,
      raisedAt: at(20000),
      resolution: { cause: 'info', at: at(20000) },
    }),
  );
  upsert(
    21000,
    alert(15, {
      type: 'task-outcome-reported',
      level: 'info',
      state: 'resolved',
      participationId: leader.participationId,
      data: { outcome: 'completed', coveredPct: 82 },
      raisedAt: at(21000),
      resolution: { cause: 'info', at: at(21000) },
    }),
  );
  upsert(24000, {
    ...snapshotSos,
    state: 'resolved',
    version: 3,
    resolution: { cause: 'false-alarm', at: at(24000) },
  });
  upsert(26000, {
    ...lost,
    state: 'resolved',
    version: 2,
    resolution: { cause: 'auto-cleared', at: at(26000) },
  });

  const broadcast = (
    offsetMs: number,
    version: number,
    statuses: ('pending' | 'delivered' | 'acknowledged')[],
  ): void => {
    const b: Broadcast = {
      broadcastId: BROADCAST_ID(2),
      incidentId,
      scope: { kind: 'all' },
      templateCode: 'return-to-assembly-point',
      text: 'Return to the assembly point.',
      createdAt: at(30000),
      createdBy: 'commander-1',
      recipients: [leader, memberA, memberB].map((p, n) => ({
        participationId: p.participationId,
        messageId: MESSAGE_ID(10 + n),
        status: statuses[n]!,
        ...(statuses[n] !== 'pending' ? { deliveredAt: at(offsetMs - 500) } : {}),
        ...(statuses[n] === 'acknowledged' ? { acknowledgedAt: at(offsetMs) } : {}),
      })),
      version,
    };
    operations(offsetMs, 'broadcast.upserted.v1', b);
  };
  broadcast(30000, 1, ['pending', 'pending', 'pending']);
  broadcast(32000, 2, ['delivered', 'delivered', 'pending']);
  broadcast(36000, 3, ['acknowledged', 'delivered', 'pending']);
  broadcast(40000, 4, ['acknowledged', 'acknowledged', 'acknowledged']);
  hint(40100);

  // Merge with the generated telemetry messages, keeping play order (non-decreasing offsets).
  const merged = [...base.messages, ...live]
    .map((m, index) => ({ m, index }))
    .sort((a, b) => a.m.offsetMs - b.m.offsetMs || a.index - b.index)
    .map(({ m }) => m);

  return { ...base, messages: merged };
}
