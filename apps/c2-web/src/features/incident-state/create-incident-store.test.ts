import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  validateCoverageSnapshot,
  validateFixture,
  validateLiveMessage,
  validateOperationsSnapshot,
  type AnyLiveMessage,
  type CoverageSnapshot,
  type MockFixture,
  type OperationsSnapshot,
} from '@sar/contracts';

type CoverageUpdatedMessage = Extract<AnyLiveMessage, { type: 'coverage.updated.v1' }>;
type CoverageGapsMessage = Extract<AnyLiveMessage, { type: 'coverage.gaps.v1' }>;
type TeamUpsertedMessage = Extract<AnyLiveMessage, { type: 'team.upserted.v1' }>;
type TaskUpsertedMessage = Extract<AnyLiveMessage, { type: 'task.upserted.v1' }>;
import { describe, expect, test } from 'vitest';
import {
  INCIDENT_ID,
  P1,
  P2,
  P3,
  TASK_1,
  TASK_2,
  TEAM_1,
  TEAM_2,
  baseFixture,
  commStatusMessage,
  participantUpsertedMessage,
  position,
  positionsMessage,
  resyncRequiredMessage,
  summary,
  taskFixture,
  taskUpsertedMessage,
  teamFixture,
  teamUpsertedMessage,
} from '../../test/fixture-builders';
import { createControllableFeed, flush, type ControllableFeed } from '../../test/controllable-feed';
import { createManualClock } from '../../test/manual-clock';
import { createFeed } from '../live-feed';
import type { StreamName, StreamSnapshot } from '../live-feed';
import { createIncidentStore, MAX_CONSECUTIVE_RESYNCS } from './create-incident-store';
import {
  selectCoverage,
  selectCoverageGaps,
  selectCoverageItems,
  selectCoverageStats,
  selectCoverageStreamStatus,
  selectIncidentLoadFailed,
  selectTaskIds,
  selectTaskQueue,
  selectTasks,
  selectTeamIds,
  selectTeams,
  type CoverageState,
} from './index';

const fixture = baseFixture();

const telemetry = (
  asOfSeq: number,
  participants = fixture.snapshots.telemetry.participants,
): StreamSnapshot => ({ stream: 'telemetry', snapshot: { asOfSeq, participants } });
const operations = (asOfSeq = 0): StreamSnapshot => ({
  stream: 'operations',
  snapshot: { ...fixture.snapshots.operations, asOfSeq },
});

/** Answer every snapshot load at once with the base snapshots (as of sequence 0). */
const answerWithBase = (stream: StreamName): StreamSnapshot | undefined => {
  if (stream === 'telemetry') return telemetry(0);
  if (stream === 'operations') return operations(0);
  return undefined;
};

async function started(
  respond: (
    stream: StreamName,
    attempt: number,
  ) => StreamSnapshot | Error | undefined = answerWithBase,
  streams: readonly StreamName[] = ['telemetry', 'operations'],
) {
  const feed = createControllableFeed({ info: { incidentId: INCIDENT_ID, streams }, respond });
  const incidentStore = createIncidentStore(feed);
  incidentStore.start();
  await flush();
  return { feed, incidentStore, state: () => incidentStore.store.getState() };
}

const loads = (feed: ControllableFeed, stream: StreamName) =>
  feed.loadLog.filter((s) => s === stream).length;

describe('starting', () => {
  test('is empty and idle before start, then loads the snapshots of the streams the feed serves', async () => {
    const feed = createControllableFeed({
      info: { incidentId: INCIDENT_ID, streams: ['telemetry', 'operations'] },
      respond: answerWithBase,
    });
    const incidentStore = createIncidentStore(feed);
    expect(incidentStore.store.getState().incident).toBeUndefined();
    expect(incidentStore.store.getState().streams.telemetry.status).toBe('idle');
    expect(feed.subscribers()).toBe(0);

    incidentStore.start();
    await flush();
    const state = incidentStore.store.getState();
    expect(state.streams).toEqual({
      telemetry: { status: 'live', lastSeq: 0 },
      operations: { status: 'live', lastSeq: 0 },
      coverage: { status: 'unavailable', lastSeq: undefined },
    });
    expect(state.incident?.mode).toBe('exercise');
    expect(state.participantIds).toEqual([P1, P2, P3]);
    expect(feed.subscribers()).toBe(1);
    expect(loads(feed, 'coverage')).toBe(0);
  });

  test('start is idempotent', async () => {
    const { feed, incidentStore } = await started();
    incidentStore.start();
    await flush();
    expect(feed.subscribers()).toBe(1);
    expect(feed.loadLog).toEqual(['telemetry', 'operations']);
  });

  test('a feed that cannot say what it serves fails every stream; the incident stays unknown', async () => {
    const feed = createControllableFeed({ info: new Error('offline') });
    const incidentStore = createIncidentStore(feed);
    incidentStore.start();
    await flush();
    const state = incidentStore.store.getState();
    expect(Object.values(state.streams).map((s) => s.status)).toEqual([
      'failed',
      'failed',
      'failed',
    ]);
    expect(selectIncidentLoadFailed(state)).toBe(true);
    expect(state.incident).toBeUndefined();
  });

  test('a snapshot that fails to load fails that stream only', async () => {
    const { state } = await started((stream) =>
      stream === 'operations' ? new Error('500') : answerWithBase(stream),
    );
    expect(state().streams.operations.status).toBe('failed');
    expect(state().streams.telemetry.status).toBe('live');
    expect(selectIncidentLoadFailed(state())).toBe(true);
  });
});

describe('participants without a position (S1-05 AC 4, ICD-002 section 4.1)', () => {
  test('a snapshot item without position becomes a participant with no position; a later positions message adds it', async () => {
    const { feed, state } = await started();
    const before = state().participants[P2];
    expect(before).toBeDefined();
    expect(before?.summary?.displayName).toBe('Searcher 02');
    expect(before?.commStatus).toBe('ok');
    expect(before?.position).toBeUndefined();
    expect(before && 'position' in before).toBe(false);
    expect(state().participantIds).toContain(P2);
    expect(state().participants[P1]?.position?.lat).toBe(31.01);

    feed.emit(positionsMessage(1, position(P2, 31.02)));
    expect(state().participants[P2]?.position?.lat).toBe(31.02);
    expect(state().participants[P2]?.summary?.displayName).toBe('Searcher 02');
    expect(state().participantIds).toEqual([P1, P2, P3]);
  });

  test('a participant known only from the operations snapshot is listed without telemetry', async () => {
    const { state } = await started();
    const p3 = state().participants[P3];
    expect(p3?.summary?.displayName).toBe('Searcher 03');
    expect(p3?.commStatus).toBeUndefined();
    expect(p3?.position).toBeUndefined();
  });

  test('a position for a participant not seen before creates the entry', async () => {
    const { feed, state } = await started();
    const stranger = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a99';
    feed.emit(positionsMessage(1, position(stranger, 31.5)));
    expect(state().participantIds).toContain(stranger);
    expect(state().participants[stranger]?.summary).toBeUndefined();
  });
});

describe('sequencing (S1-05 AC 1)', () => {
  test('messages in order are applied and advance lastSeq', async () => {
    const { feed, state } = await started();
    feed.emit(positionsMessage(1, position(P1, 31.1)));
    feed.emit(commStatusMessage(2, P1, 'no-comms'));
    feed.emit(positionsMessage(3, position(P1, 31.3)));
    expect(state().participants[P1]).toMatchObject({
      commStatus: 'no-comms',
      position: { lat: 31.3 },
    });
    expect(state().streams.telemetry).toEqual({ status: 'live', lastSeq: 3 });
    expect(loads(feed, 'telemetry')).toBe(1);
  });

  test('a duplicate is ignored: no change, no notification, no reload', async () => {
    const { feed, incidentStore, state } = await started();
    feed.emit(positionsMessage(1, position(P1, 31.1)));
    feed.emit(positionsMessage(2, position(P1, 31.2)));
    const snapshotOfState = state();
    let notifications = 0;
    incidentStore.store.subscribe(() => (notifications += 1));

    feed.emit(positionsMessage(2, position(P1, 99)));
    feed.emit(positionsMessage(1, position(P1, 98)));
    expect(state()).toBe(snapshotOfState);
    expect(state().participants[P1]?.position?.lat).toBe(31.2);
    expect(notifications).toBe(0);
    expect(loads(feed, 'telemetry')).toBe(1);
  });

  test('a gap triggers a resync: the snapshot is reloaded and the buffered message applied after it', async () => {
    const { feed, state } = await started((stream, attempt) =>
      stream === 'telemetry' && attempt === 2
        ? telemetry(2, [{ participationId: P1, commStatus: 'ok', position: position(P1, 31.2) }])
        : answerWithBase(stream),
    );
    feed.emit(positionsMessage(1, position(P1, 31.1)));
    feed.emit(positionsMessage(3, position(P1, 31.3))); // 2 is missing
    expect(loads(feed, 'telemetry')).toBe(2);
    expect(state().streams.telemetry.status).toBe('resyncing');
    expect(state().participants[P1]?.position?.lat).toBe(31.1); // the gap message is not applied yet

    await flush();
    expect(state().streams.telemetry).toEqual({ status: 'live', lastSeq: 3 });
    expect(state().participants[P1]?.position?.lat).toBe(31.3);
    expect(loads(feed, 'operations')).toBe(1); // other streams are untouched
  });

  test('when the reloaded snapshot already covers the gap, buffered messages at or below asOfSeq are dropped', async () => {
    const { feed, state } = await started((stream, attempt) =>
      stream === 'telemetry' && attempt === 2
        ? telemetry(5, [{ participationId: P1, commStatus: 'ok', position: position(P1, 31.5) }])
        : answerWithBase(stream),
    );
    feed.emit(positionsMessage(4, position(P1, 31.4))); // gap: 1..3 missing
    await flush();
    expect(state().participants[P1]?.position?.lat).toBe(31.5);
    expect(state().streams.telemetry).toEqual({ status: 'live', lastSeq: 5 });
    feed.emit(positionsMessage(6, position(P1, 31.6)));
    expect(state().participants[P1]?.position?.lat).toBe(31.6);
    expect(loads(feed, 'telemetry')).toBe(2);
  });

  test('messages that arrive while the first snapshot loads are buffered, then applied in order after it', async () => {
    const { feed, state } = await started((stream) =>
      stream === 'telemetry' ? undefined : answerWithBase(stream),
    );
    expect(state().streams.telemetry.status).toBe('loading');
    feed.emit(positionsMessage(3, position(P1, 31.3)));
    feed.emit(positionsMessage(1, position(P1, 31.1))); // at the snapshot's asOfSeq: covered by it
    feed.emit(positionsMessage(2, position(P1, 31.2)));
    expect(state().participants[P1]?.position).toBeUndefined();

    feed.pending[0]?.resolve(telemetry(1));
    await flush();
    expect(state().participants[P1]?.position?.lat).toBe(31.3);
    expect(state().streams.telemetry).toEqual({ status: 'live', lastSeq: 3 });
  });

  test('a gap that is still there after the snapshot triggers another resync', async () => {
    const { feed, state } = await started((stream, attempt) => {
      if (stream !== 'telemetry') return answerWithBase(stream);
      return attempt === 1 ? telemetry(0) : telemetry(attempt === 2 ? 0 : 2);
    });
    feed.emit(positionsMessage(3, position(P1, 31.3)));
    await flush();
    expect(loads(feed, 'telemetry')).toBe(3);
    expect(state().streams.telemetry).toEqual({ status: 'live', lastSeq: 3 });
  });

  test('a gap that never closes ends in failed after the allowed resyncs; resync retries', async () => {
    const { feed, state, incidentStore } = await started();
    feed.emit(positionsMessage(5, position(P1, 31.5))); // snapshot stays at 0: 1..4 never come
    await flush();
    expect(state().streams.telemetry.status).toBe('failed');
    expect(loads(feed, 'telemetry')).toBe(1 + MAX_CONSECUTIVE_RESYNCS);

    const before = loads(feed, 'telemetry');
    incidentStore.resync('telemetry');
    await flush();
    expect(loads(feed, 'telemetry')).toBeGreaterThan(before);
  });

  test('a message of a failed stream is ignored', async () => {
    const { feed, state } = await started((stream) =>
      stream === 'telemetry' ? new Error('500') : answerWithBase(stream),
    );
    feed.emit(positionsMessage(1, position(P1, 31.1)));
    expect(state().participants[P1]?.position).toBeUndefined();
    expect(state().streams.telemetry.status).toBe('failed');
  });

  test('streams are sequenced independently', async () => {
    const { feed, state } = await started();
    feed.emit(positionsMessage(1, position(P1, 31.1)));
    feed.emit(participantUpsertedMessage(1, summary(P1, 'Renamed')));
    feed.emit(participantUpsertedMessage(2, summary(P1, 'Renamed again')));
    expect(state().streams.telemetry.lastSeq).toBe(1);
    expect(state().streams.operations.lastSeq).toBe(2);
    expect(state().participants[P1]?.summary?.displayName).toBe('Renamed again');

    feed.emit(positionsMessage(3, position(P1, 31.3))); // telemetry gap
    expect(loads(feed, 'telemetry')).toBe(2);
    expect(loads(feed, 'operations')).toBe(1);
    expect(state().streams.operations.status).toBe('live');
  });

  test('a message of a stream the feed does not serve is ignored', async () => {
    const { feed, state } = await started();
    const coverageMessage: AnyLiveMessage = {
      type: 'coverage.updated.v1',
      incidentId: INCIDENT_ID,
      stream: 'coverage',
      seq: 5,
      time: '2026-11-25T08:15:31.500Z',
      data: {
        upserted: [],
        removedItemIds: [],
        stats: {
          searchArea: { coveredPct: 1, lowAccuracySharePct: 0 },
          tasks: [],
          isEstimate: true,
        },
      },
    };
    feed.emit(coverageMessage);
    expect(state().coverage).toBeUndefined();
    expect(state().streams.coverage.status).toBe('unavailable');
    expect(loads(feed, 'coverage')).toBe(0);
  });

  test('messages of another incident and messages without a sequence number are ignored', async () => {
    const { feed, state } = await started();
    feed.emit({ ...positionsMessage(1, position(P1, 31.1)), incidentId: 'someone-else' });
    const noSeq = positionsMessage(1, position(P1, 31.1));
    delete (noSeq as { seq?: number }).seq;
    feed.emit(noSeq);
    expect(state().participants[P1]?.position?.lat).toBe(31.01);
    expect(state().streams.telemetry.lastSeq).toBe(0);
  });

  test('a message type this client does not know advances the sequence and changes nothing', async () => {
    const { feed, state } = await started();
    const unknown = {
      ...positionsMessage(1, position(P1, 31.1)),
      type: 'something.new.v7',
      data: {},
    } as unknown as AnyLiveMessage;
    const participants = state().participants;
    feed.emit(unknown);
    expect(state().participants).toBe(participants);
    expect(state().streams.telemetry.lastSeq).toBe(1);
    feed.emit(positionsMessage(2, position(P1, 31.2)));
    expect(loads(feed, 'telemetry')).toBe(1); // no gap was seen
    expect(state().participants[P1]?.position?.lat).toBe(31.2);
  });
});

describe('stream.resync-required.v1', () => {
  test('reloads that stream from its snapshot and nothing else', async () => {
    const { feed, state } = await started((stream, attempt) =>
      stream === 'telemetry' && attempt === 2
        ? telemetry(7, [{ participationId: P1, commStatus: 'no-comms' }])
        : answerWithBase(stream),
    );
    feed.emit(positionsMessage(1, position(P1, 31.1)));
    feed.emit(resyncRequiredMessage('telemetry'));
    await flush();
    expect(loads(feed, 'telemetry')).toBe(2);
    expect(loads(feed, 'operations')).toBe(1);
    expect(state().participants[P1]).toMatchObject({ commStatus: 'no-comms' });
    expect(state().participants[P1]?.position).toBeUndefined(); // the snapshot is the truth
    expect(state().participants[P2]?.summary).toBeDefined(); // summaries belong to operations
    expect(state().streams.telemetry).toEqual({ status: 'live', lastSeq: 7 });
  });

  test('a request that arrives while a snapshot loads reloads again instead of trusting the older one', async () => {
    const { feed, state } = await started((stream) =>
      stream === 'telemetry' ? undefined : answerWithBase(stream),
    );
    feed.emit(resyncRequiredMessage('telemetry'));
    expect(feed.pending).toHaveLength(1);

    feed.pending[0]?.resolve(telemetry(1, [{ participationId: P1, commStatus: 'stale' }]));
    await flush();
    expect(loads(feed, 'telemetry')).toBe(2);
    expect(state().streams.telemetry.status).toBe('loading'); // still waiting for the second load
    expect(state().participants[P1]?.commStatus).toBeUndefined(); // the older snapshot was not applied

    feed.pending[1]?.resolve(telemetry(2, [{ participationId: P1, commStatus: 'ok' }]));
    await flush();
    expect(state().participants[P1]?.commStatus).toBe('ok');
    expect(state().streams.telemetry).toEqual({ status: 'live', lastSeq: 2 });
  });

  test('an unknown stream name in the request is ignored', async () => {
    const { feed } = await started();
    feed.emit(resyncRequiredMessage('weather'));
    feed.emit(resyncRequiredMessage('coverage')); // not served
    await flush();
    expect(feed.loadLog).toEqual(['telemetry', 'operations']);
  });
});

describe('writes are batched and stable', () => {
  test('one notification per message, one for a snapshot together with the messages buffered behind it', async () => {
    const { feed, incidentStore } = await started((stream) =>
      stream === 'telemetry' ? undefined : answerWithBase(stream),
    );
    let notifications = 0;
    incidentStore.store.subscribe(() => (notifications += 1));
    feed.emit(positionsMessage(1, position(P1, 31.1), position(P2, 31.2)));
    feed.emit(positionsMessage(2, position(P1, 31.3)));
    expect(notifications).toBe(0); // buffered
    feed.pending[0]?.resolve(telemetry(0));
    await flush();
    expect(notifications).toBe(1);

    feed.emit(positionsMessage(3, position(P1, 31.4), position(P2, 31.5)));
    expect(notifications).toBe(2);
  });

  test('a position update changes only that participant and keeps the id list reference', async () => {
    const { feed, state } = await started();
    const ids = state().participantIds;
    const p1 = state().participants[P1];
    const p3 = state().participants[P3];
    feed.emit(positionsMessage(1, position(P2, 31.2)));
    expect(state().participantIds).toBe(ids);
    expect(state().participants[P1]).toBe(p1);
    expect(state().participants[P3]).toBe(p3);
    expect(state().participants[P2]).not.toBe(p3);
  });
});

describe('stopping', () => {
  test('stop unsubscribes and ignores results that arrive later', async () => {
    const { feed, incidentStore, state } = await started((stream) =>
      stream === 'telemetry' ? undefined : answerWithBase(stream),
    );
    incidentStore.stop();
    expect(feed.subscribers()).toBe(0);
    feed.pending[0]?.resolve(telemetry(0));
    await flush();
    expect(state().streams.telemetry.status).toBe('loading');
    expect(state().participants[P1]?.commStatus).toBeUndefined();
  });
});

describe('coverage stream (S3-11: snapshot, coverage.updated.v1, coverage.gaps.v1, resync, OQ-008)', () => {
  const examplesDir = resolve(process.cwd(), '..', '..', 'contracts', 'examples');
  const readJson = <T>(filename: string): T =>
    JSON.parse(readFileSync(resolve(examplesDir, filename), 'utf8')) as T;

  test('applies S3-01 contract examples (snapshot with gaps, coverage.updated.v1, coverage.gaps.v1) through MockFeed and selectors', async () => {
    const snapshotExample = readJson<CoverageSnapshot>('c2.CoverageSnapshot.with-gaps.json');
    const updatedExample = readJson<CoverageUpdatedMessage>(
      'c2.AnyLiveMessage.coverage-updated.json',
    );
    const gapsExample = readJson<CoverageGapsMessage>('c2.AnyLiveMessage.coverage-gaps.json');
    expect(validateCoverageSnapshot(snapshotExample).ok).toBe(true);
    expect(validateLiveMessage(updatedExample).ok).toBe(true);
    expect(validateLiveMessage(gapsExample).ok).toBe(true);

    const exampleItemId = snapshotExample.items[0]!.itemId;
    const secondItemId = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e99';
    const coverageFixture: MockFixture = {
      ...baseFixture([
        {
          offsetMs: 0,
          message: {
            ...updatedExample,
            incidentId: INCIDENT_ID,
            seq: snapshotExample.asOfSeq + 1,
            data: {
              ...updatedExample.data,
              upserted: [
                ...updatedExample.data.upserted,
                {
                  ...updatedExample.data.upserted[0]!,
                  itemId: secondItemId,
                  quality: 'low-accuracy',
                },
              ],
              stats: {
                searchArea: { coveredPct: 24.5, lowAccuracySharePct: 6.2 },
                tasks: [],
                isEstimate: true,
              },
            },
          },
        },
        {
          offsetMs: 500,
          message: {
            ...gapsExample,
            incidentId: INCIDENT_ID,
            seq: snapshotExample.asOfSeq + 2,
          },
        },
      ]),
      snapshots: {
        ...baseFixture().snapshots,
        coverage: snapshotExample,
      },
    };
    expect(validateFixture(coverageFixture).ok).toBe(true);

    const clock = createManualClock(Date.parse(updatedExample.time));
    const incidentStore = createIncidentStore(
      createFeed({ kind: 'mock', fixture: coverageFixture, clock }),
    );
    incidentStore.start();
    await flush();

    // After snapshot load (before live messages advance):
    const snapState = incidentStore.store.getState();
    expect(selectCoverageStreamStatus(snapState)).toBe('live');
    const coverage: CoverageState | undefined = selectCoverage(snapState);
    expect(coverage?.stats.searchArea.coveredPct).toBe(12.5);
    expect(Object.keys(selectCoverageItems(snapState) ?? {})).toEqual([exampleItemId]);
    expect(selectCoverageGaps(snapState)?.uncovered?.type).toBe('MultiPolygon');

    // Advance clock to deliver coverage.updated.v1 (upsert existing + new item) and coverage.gaps.v1.
    clock.advance(1000);
    const liveState = incidentStore.store.getState();
    expect(Object.keys(selectCoverageItems(liveState) ?? {}).toSorted()).toEqual(
      [exampleItemId, secondItemId].toSorted(),
    );
    expect(selectCoverageStats(liveState)?.searchArea.coveredPct).toBe(24.5);
    expect(selectCoverageStats(liveState)?.searchArea.lowAccuracySharePct).toBe(6.2);
    expect(selectCoverageGaps(liveState)?.isEstimate).toBe(true);
    expect(liveState.streams.coverage.lastSeq).toBe(snapshotExample.asOfSeq + 2);
  });

  test('resync replaces the coverage state completely without duplicates (S3-11 AC 2)', async () => {
    const itemA = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e11';
    const itemB = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e12';
    const itemC = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e13';
    const baseItem = readJson<CoverageSnapshot>('c2.CoverageSnapshot.with-gaps.json').items[0]!;

    let snapshotVersion = 1;
    const { feed, state } = await started(
      (stream) => {
        if (stream !== 'coverage') return answerWithBase(stream);
        if (snapshotVersion === 1) {
          return {
            stream,
            snapshot: {
              asOfSeq: 1,
              items: [{ ...baseItem, itemId: itemA }],
              stats: {
                searchArea: { coveredPct: 5, lowAccuracySharePct: 0 },
                tasks: [],
                isEstimate: true,
              },
              gaps: { computedAt: '2026-11-25T08:01:00.000Z', isEstimate: true },
            },
          };
        }
        // Resync snapshot drops itemA, keeps updated itemB, adds itemC, and replaces gaps.
        return {
          stream,
          snapshot: {
            asOfSeq: 10,
            items: [
              { ...baseItem, itemId: itemB, quality: 'low-accuracy' },
              { ...baseItem, itemId: itemC },
            ],
            stats: {
              searchArea: { coveredPct: 31, lowAccuracySharePct: 12 },
              tasks: [],
              isEstimate: true,
            },
          },
        };
      },
      ['telemetry', 'operations', 'coverage'],
    );

    // Apply live update adding itemB at seq 2.
    feed.emit({
      type: 'coverage.updated.v1',
      incidentId: INCIDENT_ID,
      stream: 'coverage',
      seq: 2,
      time: '2026-11-25T08:02:00.000Z',
      data: {
        upserted: [{ ...baseItem, itemId: itemB }],
        removedItemIds: [],
        stats: {
          searchArea: { coveredPct: 10, lowAccuracySharePct: 0 },
          tasks: [],
          isEstimate: true,
        },
      },
    });
    expect(Object.keys(state().coverage!.items).toSorted()).toEqual([itemA, itemB]);

    // Trigger resync via gap (seq 11 while lastSeq is 2) with updated snapshot at asOfSeq 10.
    snapshotVersion = 2;
    feed.emit({
      type: 'coverage.updated.v1',
      incidentId: INCIDENT_ID,
      stream: 'coverage',
      seq: 11,
      time: '2026-11-25T08:11:00.000Z',
      data: {
        upserted: [{ ...baseItem, itemId: itemC, sweepWidthM: 40 }],
        removedItemIds: [],
        stats: {
          searchArea: { coveredPct: 35, lowAccuracySharePct: 11 },
          tasks: [],
          isEstimate: true,
        },
      },
    });
    await flush();

    // itemA is gone, itemB and itemC exist once each with no duplicates, stale gaps cleared.
    expect(Object.keys(state().coverage!.items).toSorted()).toEqual([itemB, itemC]);
    expect(state().coverage?.items[itemB]?.quality).toBe('low-accuracy');
    expect(state().coverage?.items[itemC]?.sweepWidthM).toBe(40);
    expect(state().coverage?.gaps).toBeUndefined();
    expect(state().coverage?.stats.searchArea.coveredPct).toBe(35);
    expect(state().streams.coverage).toEqual({ status: 'live', lastSeq: 11 });
  });

  test('a fixture without coverage snapshot leaves the coverage stream unavailable (S3-11 AC 3, OQ-008)', async () => {
    const clock = createManualClock();
    const incidentStore = createIncidentStore(
      createFeed({ kind: 'mock', fixture: baseFixture(), clock }),
    );
    incidentStore.start();
    await flush();

    const s = incidentStore.store.getState();
    expect(selectCoverageStreamStatus(s)).toBe('unavailable');
    expect(selectCoverage(s)).toBeUndefined();
    expect(s.streams.telemetry.status).toBe('live');
    expect(s.streams.operations.status).toBe('live');
  });

  test('a 503 stream.unavailable snapshot error marks coverage unavailable (not failed) and recovers on resync-required', async () => {
    let available = false;
    const feed = createControllableFeed({
      info: { incidentId: INCIDENT_ID, streams: ['telemetry', 'operations', 'coverage'] },
      respond: (stream) => {
        if (stream !== 'coverage') return answerWithBase(stream);
        if (!available) return undefined;
        return {
          stream,
          snapshot: {
            asOfSeq: 1,
            items: [],
            stats: {
              searchArea: { coveredPct: 0, lowAccuracySharePct: 0 },
              tasks: [],
              isEstimate: true,
            },
          },
        };
      },
    });
    const incidentStore = createIncidentStore(feed);
    incidentStore.start();
    await flush();

    // Reject the coverage snapshot with the ICD-002 §1.1 rule 4 503 Problem Details shape.
    const covLoad = feed.pending.find((l) => l.stream === 'coverage')!;
    covLoad.reject(
      Object.assign(new Error('unavailable'), { status: 503, reasonCode: 'stream.unavailable' }),
    );
    await flush();

    expect(incidentStore.store.getState().streams.coverage.status).toBe('unavailable');

    // On hub reconnect when coverage becomes served, stream.resync-required.v1 recovers it.
    available = true;
    feed.emit(resyncRequiredMessage('coverage'));
    await flush();
    expect(incidentStore.store.getState().streams.coverage).toEqual({ status: 'live', lastSeq: 1 });
  });
});

describe('the store cannot tell the feed implementation (S1-05 AC 3)', () => {
  const messages: MockFixture['messages'] = [
    { offsetMs: 0, message: positionsMessage(1, position(P2, 31.2)) },
    { offsetMs: 500, message: commStatusMessage(2, P3, 'no-comms') },
    { offsetMs: 500, message: participantUpsertedMessage(1, summary(P3, 'Searcher 03 renamed')) },
    { offsetMs: 900, message: positionsMessage(3, position(P1, 31.3), position(P3, 31.4)) },
  ];

  test('the recorded feed and a hand-written feed give the same state for the same data', async () => {
    const clock = createManualClock(Date.parse(messages[0]!.message.time));
    const mock = createIncidentStore(
      createFeed({ kind: 'mock', fixture: baseFixture(messages), clock }),
    );
    mock.start();
    await flush();
    clock.advance(1000);

    const { feed, state } = await started();
    for (const { message } of messages) feed.emit(message);

    // Same data; only the recorded run reports when it opened (OQ-044).
    const { openedAt, ...recorded } = mock.store.getState();
    expect(openedAt).toBeDefined();
    expect(recorded).toEqual(state());
    expect(mock.store.getState().participants[P2]?.position?.lat).toBe(31.2);
  });

  test('an old fixture played through the store reports current rebased update times (S2-18 AC 1)', async () => {
    const playbackStart = Date.parse('2026-12-10T09:00:00.000Z'); // 15 days after the builder fixture
    const clock = createManualClock(playbackStart);
    const incidentStore = createIncidentStore(
      createFeed({ kind: 'mock', fixture: baseFixture(messages), clock }),
    );
    incidentStore.start();
    await flush();
    clock.advance(1000);

    const p1ReceivedAt = incidentStore.store.getState().participants[P1]?.position?.receivedAt;
    const p3LastData = incidentStore.store.getState().participants[P3]?.lastDataReceivedAt;
    expect(p1ReceivedAt).toBe('2026-12-10T09:00:00.000Z');
    expect(p3LastData).toBe('2026-12-10T09:00:00.000Z');
    expect(clock.now() - Date.parse(p1ReceivedAt!)).toBe(1000);
  });

  test('playing a fixture is deterministic: two runs end in equal states, however time is stepped', async () => {
    const run = async (steps: number[]) => {
      const clock = createManualClock();
      const incidentStore = createIncidentStore(
        createFeed({ kind: 'mock', fixture: baseFixture(messages), clock }),
      );
      incidentStore.start();
      await flush();
      for (const step of steps) clock.advance(step);
      return incidentStore.store.getState();
    };
    const a = await run([5000]);
    expect(await run([5000])).toEqual(a);
    expect(await run([100, 100, 300, 500, 4000])).toEqual(a);
    expect(a.streams.telemetry.lastSeq).toBe(3);
  });

  test('a resync in the middle of playback loses nothing: the recorded feed replays what it already played', async () => {
    const clock = createManualClock();
    const incidentStore = createIncidentStore(
      createFeed({ kind: 'mock', fixture: baseFixture(messages), clock }),
    );
    incidentStore.start();
    await flush();
    clock.advance(600); // seq 1 and 2 of telemetry played
    const before = incidentStore.store.getState().participants;

    incidentStore.resync('telemetry');
    await flush();
    expect(incidentStore.store.getState().participants).toEqual(before);
    expect(incidentStore.store.getState().streams.telemetry).toEqual({
      status: 'live',
      lastSeq: 2,
    });
    clock.advance(1000);
    expect(incidentStore.store.getState().streams.telemetry.lastSeq).toBe(3);
    expect(incidentStore.store.getState().participants[P1]?.position?.lat).toBe(31.3);
  });

  test('a fixture with a gap fails its stream instead of looping forever', async () => {
    const clock = createManualClock();
    const gappy = baseFixture([
      { offsetMs: 0, message: positionsMessage(1, position(P1, 31.1)) },
      { offsetMs: 100, message: positionsMessage(5, position(P1, 31.5)) },
    ]);
    const incidentStore = createIncidentStore(createFeed({ kind: 'mock', fixture: gappy, clock }));
    incidentStore.start();
    await flush();
    clock.advance(1000);
    await flush();
    expect(incidentStore.store.getState().streams.telemetry.status).toBe('failed');
  });
});

describe('teams and tasks in operations stream (S6-22 AC 1, AC 2, AC 4)', () => {
  const examplesDir = resolve(process.cwd(), '..', '..', 'contracts', 'examples');
  const readJson = <T>(filename: string): T =>
    JSON.parse(readFileSync(resolve(examplesDir, filename), 'utf8')) as T;

  test('loads S6-01 operations snapshot with teams and tasks and applies live team.upserted.v1 / task.upserted.v1', async () => {
    const opsExample = readJson<OperationsSnapshot>(
      'c2.OperationsSnapshot.with-teams-and-tasks.json',
    );
    const teamMsg = readJson<TeamUpsertedMessage>('c2.AnyLiveMessage.team-upserted.json');
    const taskMsg = readJson<TaskUpsertedMessage>('c2.AnyLiveMessage.task-upserted.json');
    expect(validateOperationsSnapshot(opsExample).ok).toBe(true);
    expect(validateLiveMessage(teamMsg).ok).toBe(true);
    expect(validateLiveMessage(taskMsg).ok).toBe(true);

    const teamId = opsExample.teams![0]!.teamId;
    const taskId = opsExample.tasks![0]!.taskId;

    const { feed, state } = await started((stream) =>
      stream === 'operations'
        ? { stream: 'operations', snapshot: opsExample }
        : answerWithBase(stream),
    );

    expect(selectTeamIds(state())).toEqual([teamId]);
    expect(selectTeams(state())[teamId]?.name).toBe('Alpha');
    expect(selectTaskIds(state())).toEqual([taskId]);
    expect(selectTasks(state())[taskId]?.name).toBe('North ridge');
    expect(selectTaskQueue(state())).toHaveLength(1);

    // Apply newer versions of both team and task via live messages
    feed.emit({
      ...teamMsg,
      incidentId: INCIDENT_ID,
      seq: opsExample.asOfSeq + 1,
      data: { ...teamMsg.data, name: 'Alpha Updated', version: teamMsg.data.version + 1 },
    });
    feed.emit({
      ...taskMsg,
      incidentId: INCIDENT_ID,
      seq: opsExample.asOfSeq + 2,
      data: {
        ...taskMsg.data,
        name: 'North ridge extended',
        state: 'closed',
        queue: undefined,
        version: taskMsg.data.version + 1,
      },
    });

    expect(selectTeams(state())[teamId]?.name).toBe('Alpha Updated');
    expect(selectTasks(state())[taskId]?.name).toBe('North ridge extended');
    expect(selectTasks(state())[taskId]?.state).toBe('closed');
    expect(selectTaskQueue(state())).toEqual([]);
  });

  test('resync reloads teams and tasks from operations snapshot cleanly without stale entries (S6-22 AC 4)', async () => {
    const initialTeam = teamFixture(TEAM_1, 'Alpha', { version: 1 });
    const initialTask = taskFixture(TASK_1, 'Sector A', { version: 1 });
    const liveTeam = teamFixture(TEAM_2, 'Bravo', { version: 2 });
    const liveTask = taskFixture(TASK_2, 'Sector B', { version: 2 });
    const resyncTeam = teamFixture(TEAM_1, 'Alpha Resynced', { version: 5 });
    const resyncTask = taskFixture(TASK_2, 'Sector B Resynced', { version: 5 });

    const { feed, state } = await started((stream, attempt) => {
      if (stream !== 'operations') return answerWithBase(stream);
      if (attempt === 1) {
        return {
          stream: 'operations',
          snapshot: {
            ...fixture.snapshots.operations,
            asOfSeq: 1,
            teams: [initialTeam],
            tasks: [initialTask],
          },
        };
      }
      return {
        stream: 'operations',
        snapshot: {
          ...fixture.snapshots.operations,
          asOfSeq: 10,
          teams: [resyncTeam],
          tasks: [resyncTask],
        },
      };
    });

    feed.emit(teamUpsertedMessage(2, liveTeam));
    feed.emit(taskUpsertedMessage(3, liveTask));
    expect(selectTeamIds(state())).toEqual([TEAM_1, TEAM_2]);
    expect(selectTaskIds(state())).toEqual([TASK_1, TASK_2]);

    feed.emit(resyncRequiredMessage('operations'));
    await flush();

    expect(loads(feed, 'operations')).toBe(2);
    expect(selectTeamIds(state())).toEqual([TEAM_1]);
    expect(selectTeams(state())[TEAM_1]?.name).toBe('Alpha Resynced');
    expect(selectTeams(state())[TEAM_2]).toBeUndefined();
    expect(selectTaskIds(state())).toEqual([TASK_2]);
    expect(selectTasks(state())[TASK_2]?.name).toBe('Sector B Resynced');
    expect(selectTasks(state())[TASK_1]).toBeUndefined();
    expect(state().streams.operations).toEqual({ status: 'live', lastSeq: 10 });
  });
});
