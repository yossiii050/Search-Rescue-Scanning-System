import type { Alert, Broadcast, MockFixture, OperationsSnapshot } from '@sar/contracts';
import { describe, expect, it } from 'vitest';
import alertsFixture from '../../../../../tools/fixture-gen/samples/alerts.fixture.json';
import { createControllableFeed, flush } from '../../test/controllable-feed';
import { createManualClock } from '../../test/manual-clock';
import { createFeed, type LiveIncidentFeed } from '../live-feed';
import { createIncidentStore, type IncidentState } from './create-incident-store';
import {
  filterRecentLiveInfoAlerts,
  selectAlerts,
  selectAlertsSummaryHintCount,
  selectBroadcastList,
  selectInDistressParticipantIds,
  selectInfoToastAlerts,
  selectLiveInfoAlerts,
  selectOpenCriticalAlerts,
  selectOpenCriticalFindings,
  selectOpenWarnings,
  selectTakeoverQueue,
} from '.';

const INCIDENT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_INCIDENT_ID = '22222222-2222-4222-8222-222222222222';
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const P2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function makeAlert(
  overrides: Partial<Alert> & { alertId: string; type: string; level: string },
): Alert {
  return {
    incidentId: INCIDENT_ID,
    state: 'open',
    raisedAt: '2026-12-03T10:00:00.000Z',
    data: {},
    version: 1,
    ...overrides,
  };
}

function makeBroadcast(overrides: Partial<Broadcast> & { broadcastId: string }): Broadcast {
  return {
    incidentId: INCIDENT_ID,
    scope: { kind: 'all' },
    text: 'Return to assembly point',
    createdAt: '2026-12-03T10:00:00.000Z',
    createdBy: 'commander-1',
    recipients: [
      {
        participationId: P1,
        messageId: '99999999-9999-4999-8999-999999999991',
        status: 'pending',
      },
    ],
    version: 1,
    ...overrides,
  };
}

function makeOpsSnapshot(overrides: Partial<OperationsSnapshot> = {}): OperationsSnapshot {
  return {
    asOfSeq: 10,
    incident: {
      incidentId: INCIDENT_ID,
      name: 'Alerts test',
      mode: 'exercise',
      state: 'open',
      primaryReferencePoint: { lat: 31.01, lon: 34.95 },
      searchArea: { type: 'Point', coordinates: [34.95, 31.01] },
      searchAreaShape: { type: 'circle', radiusM: 500 },
      openedAt: '2026-12-03T09:00:00.000Z',
      version: 1,
    },
    participants: [],
    alerts: [],
    broadcasts: [],
    ...overrides,
  };
}

function createOpsFeed(snapshot: OperationsSnapshot) {
  return createControllableFeed({
    info: { incidentId: INCIDENT_ID, streams: ['operations'] },
    respond: (stream) => (stream === 'operations' ? { stream: 'operations', snapshot } : undefined),
  });
}

describe('alerts and broadcasts state & selectors (ICD-002 §5.14–5.16, S7-20 AC 1)', () => {
  it('Rule 1: takeover queue contains open unacknowledged Critical alerts ordered by raisedAt and removes them when acknowledged or resolved', async () => {
    const a2 = makeAlert({
      alertId: 'a-2',
      type: 'critical-finding',
      level: 'critical',
      raisedAt: '2026-12-03T10:00:02.000Z',
    });
    const a1 = makeAlert({
      alertId: 'a-1',
      type: 'sos',
      level: 'critical',
      participationId: P1,
      raisedAt: '2026-12-03T10:00:01.000Z',
    });
    const aAck = makeAlert({
      alertId: 'a-ack',
      type: 'sos',
      level: 'critical',
      participationId: P2,
      raisedAt: '2026-12-03T10:00:00.000Z',
      acknowledgement: { by: 'op-1', at: '2026-12-03T10:00:00.500Z' },
    });

    const feed = createOpsFeed(makeOpsSnapshot({ alerts: [a2, a1, aAck] }));
    const controller = createIncidentStore(feed);
    controller.start();
    await flush();

    const state1 = controller.store.getState();
    expect(selectTakeoverQueue(state1).map((a) => a.alertId)).toEqual(['a-1', 'a-2']);
    expect(selectOpenCriticalAlerts(state1).map((a) => a.alertId)).toEqual(['a-ack', 'a-1', 'a-2']);

    // Acknowledge a-1 -> leaves takeover queue, stays in open critical
    feed.emit({
      type: 'alert.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 11,
      time: '2026-12-03T10:00:05.000Z',
      data: {
        ...a1,
        acknowledgement: { by: 'op-2', at: '2026-12-03T10:00:05.000Z' },
        version: 2,
      },
    });
    expect(selectTakeoverQueue(controller.store.getState()).map((a) => a.alertId)).toEqual(['a-2']);

    // Resolve a-2 -> leaves takeover queue and open critical findings
    feed.emit({
      type: 'alert.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 12,
      time: '2026-12-03T10:00:06.000Z',
      data: {
        ...a2,
        state: 'resolved',
        resolution: { cause: 'handled', by: 'op-2', at: '2026-12-03T10:00:06.000Z' },
        version: 2,
      },
    });
    expect(selectTakeoverQueue(controller.store.getState())).toEqual([]);
    expect(selectOpenCriticalFindings(controller.store.getState())).toEqual([]);

    // Stale lower version is ignored
    feed.emit({
      type: 'alert.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 13,
      time: '2026-12-03T10:00:07.000Z',
      data: { ...a2, version: 1 },
    });
    expect(selectAlerts(controller.store.getState())['a-2']?.state).toBe('resolved');
  });

  it('Rule 3: open Warnings are listed newest first and removed when resolved or auto-cleared', async () => {
    const wOld = makeAlert({
      alertId: 'w-old',
      type: 'battery-critical',
      level: 'warning',
      participationId: P1,
      raisedAt: '2026-12-03T10:00:01.000Z',
    });
    const wNew = makeAlert({
      alertId: 'w-new',
      type: 'lost-contact',
      level: 'warning',
      participationId: P2,
      raisedAt: '2026-12-03T10:00:10.000Z',
    });

    const feed = createOpsFeed(makeOpsSnapshot({ alerts: [wOld, wNew] }));
    const controller = createIncidentStore(feed);
    controller.start();
    await flush();

    expect(selectOpenWarnings(controller.store.getState()).map((w) => w.alertId)).toEqual([
      'w-new',
      'w-old',
    ]);

    // Auto-clear wNew
    feed.emit({
      type: 'alert.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 11,
      time: '2026-12-03T10:00:20.000Z',
      data: {
        ...wNew,
        state: 'resolved',
        resolution: { cause: 'auto-cleared', at: '2026-12-03T10:00:20.000Z' },
        version: 2,
      },
    });

    expect(selectOpenWarnings(controller.store.getState()).map((w) => w.alertId)).toEqual([
      'w-old',
    ]);
  });

  it('Rule 4: Info alerts from snapshot are never shown as toasts; live Info alerts are kept only if < 60 s old by server clock', async () => {
    const snapshotInfo = makeAlert({
      alertId: 'info-snap',
      type: 'participant-joined',
      level: 'info',
      state: 'resolved',
      raisedAt: '2026-12-03T10:00:00.000Z',
      resolution: { cause: 'info', at: '2026-12-03T10:00:00.000Z' },
    });

    const feed = createOpsFeed(makeOpsSnapshot({ alerts: [snapshotInfo] }));
    const controller = createIncidentStore(feed);
    controller.start();
    await flush();

    const nowMs = Date.parse('2026-12-03T10:00:10.000Z');
    expect(selectLiveInfoAlerts(controller.store.getState())).toEqual([]);
    expect(selectInfoToastAlerts(nowMs)(controller.store.getState())).toEqual([]);

    // Live Info alert raised 5 s ago -> included
    const liveFresh = makeAlert({
      alertId: 'info-live-fresh',
      type: 'assignment-accepted',
      level: 'info',
      state: 'resolved',
      raisedAt: '2026-12-03T10:00:05.000Z',
      resolution: { cause: 'info', at: '2026-12-03T10:00:05.000Z' },
    });
    // Live Info alert raised 65 s ago -> excluded by 60 s window
    const liveStale = makeAlert({
      alertId: 'info-live-stale',
      type: 'participant-checked-out',
      level: 'info',
      state: 'resolved',
      raisedAt: '2026-12-03T09:59:05.000Z',
      resolution: { cause: 'info', at: '2026-12-03T09:59:05.000Z' },
    });

    feed.emit({
      type: 'alert.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 11,
      time: '2026-12-03T10:00:10.000Z',
      data: { ...liveFresh },
    });
    feed.emit({
      type: 'alert.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 12,
      time: '2026-12-03T10:00:10.000Z',
      data: { ...liveStale },
    });

    const filtered = filterRecentLiveInfoAlerts(
      selectLiveInfoAlerts(controller.store.getState()),
      nowMs,
    );
    expect(filtered.map((a) => a.alertId)).toEqual(['info-live-fresh']);
  });

  it('Rule 5: In distress holds participants with an open SOS, even after acknowledgement, until resolved', async () => {
    const sos = makeAlert({
      alertId: 'sos-1',
      type: 'sos',
      level: 'critical',
      participationId: P1,
      raisedAt: '2026-12-03T10:00:00.000Z',
    });
    const feed = createOpsFeed(makeOpsSnapshot({ alerts: [sos] }));
    const controller = createIncidentStore(feed);
    controller.start();
    await flush();

    expect(selectInDistressParticipantIds(controller.store.getState()).has(P1)).toBe(true);

    // Acknowledge -> still In distress (FR-808 AC 1)
    feed.emit({
      type: 'alert.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 11,
      time: '2026-12-03T10:00:05.000Z',
      data: {
        ...sos,
        acknowledgement: { by: 'op-1', at: '2026-12-03T10:00:05.000Z' },
        version: 2,
      },
    });
    expect(selectInDistressParticipantIds(controller.store.getState()).has(P1)).toBe(true);

    // Resolve -> In distress clears
    feed.emit({
      type: 'alert.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 12,
      time: '2026-12-03T10:00:10.000Z',
      data: {
        ...sos,
        state: 'resolved',
        resolution: {
          cause: 'resolved',
          by: 'cmdr-1',
          at: '2026-12-03T10:00:10.000Z',
          note: 'Safe',
        },
        version: 3,
      },
    });
    expect(selectInDistressParticipantIds(controller.store.getState()).has(P1)).toBe(false);
  });

  it('keeps broadcasts by id with higher version and orders newest first', async () => {
    const b1 = makeBroadcast({ broadcastId: 'b-1', createdAt: '2026-12-03T10:00:00.000Z' });
    const b2 = makeBroadcast({ broadcastId: 'b-2', createdAt: '2026-12-03T10:05:00.000Z' });
    const feed = createOpsFeed(makeOpsSnapshot({ broadcasts: [b1] }));
    const controller = createIncidentStore(feed);
    controller.start();
    await flush();

    feed.emit({
      type: 'broadcast.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 11,
      time: '2026-12-03T10:05:00.000Z',
      data: { ...b2 },
    });
    feed.emit({
      type: 'broadcast.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 12,
      time: '2026-12-03T10:06:00.000Z',
      data: {
        ...b1,
        recipients: [{ ...b1.recipients[0]!, status: 'acknowledged' }],
        version: 2,
      },
    });
    // Lower version ignored
    feed.emit({
      type: 'broadcast.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 13,
      time: '2026-12-03T10:07:00.000Z',
      data: { ...b1, version: 1 },
    });

    const list = selectBroadcastList(controller.store.getState());
    expect(list.map((b) => b.broadcastId)).toEqual(['b-2', 'b-1']);
    expect(list[1]?.recipients[0]?.status).toBe('acknowledged');
  });

  it('increments alertsSummaryHintCount on alerts.summary-changed.v1 even for another incident', async () => {
    const feed = createOpsFeed(makeOpsSnapshot());
    const controller = createIncidentStore(feed);
    controller.start();
    await flush();

    expect(selectAlertsSummaryHintCount(controller.store.getState())).toBe(0);

    feed.emit({
      type: 'alerts.summary-changed.v1',
      incidentId: OTHER_INCIDENT_ID,
      stream: 'control',
      time: '2026-12-03T10:01:00.000Z',
      data: { incidentId: OTHER_INCIDENT_ID },
    });

    expect(selectAlertsSummaryHintCount(controller.store.getState())).toBe(1);
  });

  it('plays the S7-02 alerts.fixture.json through createIncidentStore without errors', async () => {
    const clock = createManualClock(Date.parse('2026-12-03T12:00:00.000Z'));
    const feed: LiveIncidentFeed = createFeed({
      kind: 'mock',
      fixture: alertsFixture as unknown as MockFixture,
      clock,
    });
    const controller = createIncidentStore(feed);
    controller.start();
    await flush();

    const initial: IncidentState = controller.store.getState();
    // Snapshot has 1 acknowledged open SOS, 2 open Warnings, 1 Info alert (not in liveInfoAlerts), 1 broadcast
    expect(selectInDistressParticipantIds(initial).size).toBe(1);
    expect(selectOpenWarnings(initial).length).toBe(2);
    expect(selectLiveInfoAlerts(initial).length).toBe(0);
    expect(selectBroadcastList(initial).length).toBe(1);

    // Advance 3 seconds -> critical alerts arrive
    clock.advance(3_000);
    await flush();
    expect(selectTakeoverQueue(controller.store.getState()).length).toBeGreaterThanOrEqual(1);

    // Advance through the whole scenario (45 s)
    clock.advance(45_000);
    await flush();
    expect(selectAlertsSummaryHintCount(controller.store.getState())).toBeGreaterThanOrEqual(1);
    controller.stop();
  });
});
