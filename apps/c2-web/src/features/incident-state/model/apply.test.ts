import type { CoverageItem, CoverageSnapshot } from '@sar/contracts';
import { describe, expect, test } from 'vitest';
import {
  INCIDENT_ID,
  P1,
  P2,
  P3,
  baseFixture,
  commStatusMessage,
  position,
  positionsMessage,
  summary,
} from '../../../test/fixture-builders';
import {
  applyCoverageSnapshot,
  applyMessage,
  applyOperationsSnapshot,
  applyTelemetrySnapshot,
} from './apply';
import { EMPTY_INCIDENT_DATA } from './types';

const fixture = baseFixture();
const loaded = applyOperationsSnapshot(
  applyTelemetrySnapshot(EMPTY_INCIDENT_DATA, fixture.snapshots.telemetry),
  fixture.snapshots.operations,
);

const ITEM_1 = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e01';
const ITEM_2 = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e02';

function coverageItem(itemId: string, quality: 'normal' | 'low-accuracy' = 'normal'): CoverageItem {
  return {
    itemId,
    participationId: P1,
    sourceType: 'simulator',
    type: 'area',
    depth: 'thorough',
    quality,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [34.95, 31.01],
          [34.951, 31.01],
          [34.951, 31.011],
          [34.95, 31.011],
          [34.95, 31.01],
        ],
      ],
    },
    fromTime: '2026-11-25T08:00:00.000Z',
    toTime: '2026-11-25T08:05:00.000Z',
    sweepWidthM: 20,
  };
}

describe('snapshots', () => {
  test('the two snapshots merge into one participant each, whichever comes first', () => {
    const otherOrder = applyTelemetrySnapshot(
      applyOperationsSnapshot(EMPTY_INCIDENT_DATA, fixture.snapshots.operations),
      fixture.snapshots.telemetry,
    );
    expect(otherOrder.participants).toEqual(loaded.participants);
    expect(loaded.participantIds.toSorted()).toEqual([P1, P2, P3]);
  });

  test('a telemetry snapshot replaces telemetry data and keeps summaries', () => {
    const next = applyTelemetrySnapshot(loaded, {
      asOfSeq: 9,
      participants: [{ participationId: P2, commStatus: 'no-comms', position: position(P2, 31.9) }],
    });
    expect(next.participants[P1]).toEqual({
      participationId: P1,
      summary: summary(P1, 'Searcher 01'),
    });
    expect(next.participants[P2]).toMatchObject({
      commStatus: 'no-comms',
      position: { lat: 31.9 },
    });
  });

  test('a participant that only the replaced snapshot knew disappears', () => {
    const telemetryOnly = applyTelemetrySnapshot(EMPTY_INCIDENT_DATA, fixture.snapshots.telemetry);
    const next = applyTelemetrySnapshot(telemetryOnly, { asOfSeq: 1, participants: [] });
    expect(next.participantIds).toEqual([]);
    expect(next.participants).toEqual({});
  });

  test('an operations snapshot replaces the incident and the summaries', () => {
    const next = applyOperationsSnapshot(loaded, {
      ...fixture.snapshots.operations,
      participants: [summary(P1, 'Renamed')],
    });
    expect(next.participants[P1]?.summary?.displayName).toBe('Renamed');
    expect(next.participants[P1]?.position?.lat).toBe(31.01); // telemetry kept
    expect(next.participants[P3]).toBeUndefined();
    expect(next.incident?.incidentId).toBe(INCIDENT_ID);
  });

  test('a coverage snapshot replaces items, stats, and gaps without keeping stale items or gaps', () => {
    const initial: CoverageSnapshot = {
      asOfSeq: 1,
      items: [coverageItem(ITEM_1), coverageItem(ITEM_2)],
      stats: {
        searchArea: { coveredPct: 12.5, lowAccuracySharePct: 1.5 },
        tasks: [],
        isEstimate: true,
      },
      gaps: {
        uncovered: {
          type: 'Polygon',
          coordinates: [
            [
              [34.95, 31.01],
              [34.96, 31.01],
              [34.96, 31.02],
              [34.95, 31.02],
              [34.95, 31.01],
            ],
          ],
        },
        computedAt: '2026-11-25T08:05:00.000Z',
        isEstimate: true,
      },
    };
    const withCoverage = applyCoverageSnapshot(loaded, initial);
    expect(Object.keys(withCoverage.coverage!.items)).toEqual([ITEM_1, ITEM_2]);
    expect(withCoverage.coverage?.gaps?.computedAt).toBe('2026-11-25T08:05:00.000Z');

    // Replacement snapshot without ITEM_1 and without gaps clears both cleanly.
    const replaced = applyCoverageSnapshot(withCoverage, {
      asOfSeq: 5,
      items: [coverageItem(ITEM_2, 'low-accuracy')],
      stats: {
        searchArea: { coveredPct: 20, lowAccuracySharePct: 5 },
        tasks: [],
        isEstimate: true,
      },
    });
    expect(Object.keys(replaced.coverage!.items)).toEqual([ITEM_2]);
    expect(replaced.coverage?.items[ITEM_2]?.quality).toBe('low-accuracy');
    expect(replaced.coverage?.gaps).toBeUndefined();
    expect(replaced.coverage?.stats.searchArea.coveredPct).toBe(20);
  });
});

describe('messages', () => {
  test('comm status replaces the previous source flags instead of merging them', () => {
    const withFlags = commStatusMessage(1, P1, 'ok');
    withFlags.data = { ...withFlags.data, sourceFlags: ['clock-skew'] };
    const flagged = applyMessage(loaded, withFlags);
    expect(flagged.participants[P1]?.sourceFlags).toEqual(['clock-skew']);
    const cleared = applyMessage(flagged, commStatusMessage(2, P1, 'no-comms'));
    expect(cleared.participants[P1]?.sourceFlags).toBeUndefined();
    expect(cleared.participants[P1]?.commStatus).toBe('no-comms');
  });

  test('coverage.updated.v1 upserts by itemId, removes removedItemIds, updates stats, and preserves gaps', () => {
    const withCoverage = applyCoverageSnapshot(loaded, {
      asOfSeq: 1,
      items: [coverageItem(ITEM_1)],
      stats: {
        searchArea: { coveredPct: 5, lowAccuracySharePct: 0 },
        tasks: [],
        isEstimate: true,
      },
      gaps: {
        computedAt: '2026-11-25T08:05:00.000Z',
        isEstimate: true,
      },
    });

    const updated = applyMessage(withCoverage, {
      type: 'coverage.updated.v1',
      incidentId: INCIDENT_ID,
      stream: 'coverage',
      seq: 2,
      time: '2026-11-25T08:06:00.000Z',
      data: {
        upserted: [coverageItem(ITEM_1, 'low-accuracy'), coverageItem(ITEM_2)],
        removedItemIds: [],
        stats: {
          searchArea: { coveredPct: 14, lowAccuracySharePct: 3 },
          tasks: [],
          isEstimate: true,
        },
      },
    });

    expect(Object.keys(updated.coverage!.items).toSorted()).toEqual([ITEM_1, ITEM_2]);
    expect(updated.coverage?.items[ITEM_1]?.quality).toBe('low-accuracy');
    expect(updated.coverage?.stats.searchArea.coveredPct).toBe(14);
    expect(updated.coverage?.gaps?.computedAt).toBe('2026-11-25T08:05:00.000Z');

    const removed = applyMessage(updated, {
      type: 'coverage.updated.v1',
      incidentId: INCIDENT_ID,
      stream: 'coverage',
      seq: 3,
      time: '2026-11-25T08:07:00.000Z',
      data: {
        upserted: [],
        removedItemIds: [ITEM_1],
        stats: {
          searchArea: { coveredPct: 7, lowAccuracySharePct: 0 },
          tasks: [],
          isEstimate: true,
        },
      },
    });
    expect(Object.keys(removed.coverage!.items)).toEqual([ITEM_2]);
    expect(removed.coverage?.gaps?.computedAt).toBe('2026-11-25T08:05:00.000Z');
  });

  test('coverage.gaps.v1 updates gaps including clearing uncovered when fully covered', () => {
    const withCoverage = applyCoverageSnapshot(loaded, {
      asOfSeq: 1,
      items: [coverageItem(ITEM_1)],
      stats: {
        searchArea: { coveredPct: 50, lowAccuracySharePct: 0 },
        tasks: [],
        isEstimate: true,
      },
    });

    const withGaps = applyMessage(withCoverage, {
      type: 'coverage.gaps.v1',
      incidentId: INCIDENT_ID,
      stream: 'coverage',
      seq: 2,
      time: '2026-11-25T08:06:00.000Z',
      data: {
        uncovered: {
          type: 'Polygon',
          coordinates: [
            [
              [34.95, 31.01],
              [34.96, 31.01],
              [34.96, 31.02],
              [34.95, 31.02],
              [34.95, 31.01],
            ],
          ],
        },
        computedAt: '2026-11-25T08:06:00.000Z',
        isEstimate: true,
      },
    });
    expect(withGaps.coverage?.gaps?.uncovered?.type).toBe('Polygon');
    expect(withGaps.coverage?.items).toBe(withCoverage.coverage?.items);

    const fullyCovered = applyMessage(withGaps, {
      type: 'coverage.gaps.v1',
      incidentId: INCIDENT_ID,
      stream: 'coverage',
      seq: 3,
      time: '2026-11-25T08:07:00.000Z',
      data: {
        computedAt: '2026-11-25T08:07:00.000Z',
        isEstimate: true,
      },
    });
    expect(fullyCovered.coverage?.gaps?.uncovered).toBeUndefined();
    expect(fullyCovered.coverage?.gaps?.computedAt).toBe('2026-11-25T08:07:00.000Z');
  });

  test('a message that changes nothing returns the same data object', () => {
    const unknown = {
      ...positionsMessage(1, position(P1, 1)),
      type: 'future.type.v3',
    } as unknown as Parameters<typeof applyMessage>[1];
    expect(applyMessage(loaded, unknown)).toBe(loaded);
  });

  test('the data of an earlier state is never mutated', () => {
    const before = structuredClone(loaded);
    applyMessage(loaded, positionsMessage(1, position(P2, 31.7)));
    expect(loaded).toEqual(before);
  });

  test('reference-point.upserted.v1 adds, updates, and ignores stale versions', () => {
    const added = applyMessage(loaded, {
      type: 'reference-point.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 11,
      time: '2026-11-25T08:08:00.000Z',
      data: {
        referencePointId: 'rp-1',
        incidentId: INCIDENT_ID,
        type: 'pls',
        location: { lat: 31.02, lon: 34.96 },
        isPrimary: false,
        version: 2,
      },
    });
    expect(added.referencePointIds).toEqual(['rp-1']);
    expect(added.referencePoints['rp-1']?.version).toBe(2);

    const stale = applyMessage(added, {
      type: 'reference-point.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 12,
      time: '2026-11-25T08:09:00.000Z',
      data: {
        referencePointId: 'rp-1',
        incidentId: INCIDENT_ID,
        type: 'lkp',
        location: { lat: 31.0, lon: 34.9 },
        isPrimary: false,
        version: 1,
      },
    });
    expect(stale).toBe(added);
    expect(stale.referencePoints['rp-1']?.type).toBe('pls');
  });

  test('subject.updated.v1 adds, updates, and ignores stale versions without holding sensitive fields', () => {
    const added = applyMessage(loaded, {
      type: 'subject.updated.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 13,
      time: '2026-11-25T08:10:00.000Z',
      data: {
        subjectId: 'sub-1',
        incidentId: INCIDENT_ID,
        displayLabel: 'Hiker A',
        hasPhoto: false,
        version: 2,
      },
    });
    expect(added.subjectIds).toEqual(['sub-1']);
    expect(added.subjects['sub-1']?.displayLabel).toBe('Hiker A');

    const stale = applyMessage(added, {
      type: 'subject.updated.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 14,
      time: '2026-11-25T08:11:00.000Z',
      data: {
        subjectId: 'sub-1',
        incidentId: INCIDENT_ID,
        displayLabel: 'Stale Name',
        hasPhoto: false,
        version: 1,
      },
    });
    expect(stale).toBe(added);
    expect(stale.subjects['sub-1']?.displayLabel).toBe('Hiker A');
  });

  test('log.entry-added.v1 appends live entries and deduplicates by entryId', () => {
    const entry = {
      entryId: 'log-1',
      incidentId: INCIDENT_ID,
      logSeq: 5,
      serverTime: '2026-11-25T08:12:00.000Z',
      actor: 'Commander Dana',
      type: 'manual-entry',
      refs: [],
      data: {},
      text: 'Team 1 reached ridge',
    };
    const added = applyMessage(loaded, {
      type: 'log.entry-added.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 15,
      time: '2026-11-25T08:12:00.000Z',
      data: entry,
    });
    expect(added.liveLogEntries).toEqual([entry]);
    const duplicate = applyMessage(added, {
      type: 'log.entry-added.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 16,
      time: '2026-11-25T08:12:01.000Z',
      data: entry,
    });
    expect(duplicate).toBe(added);
  });

  test('S6-22 AC 1 & AC 2: operations snapshot plus team/task/participant updates converge and ignore older versions', () => {
    const teamId = '7b1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e31';
    const taskId = '9d1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e51';
    const withSnapshot = applyOperationsSnapshot(EMPTY_INCIDENT_DATA, {
      ...fixture.snapshots.operations,
      participants: [
        {
          ...summary(P1, 'Searcher 01'),
          qualifications: ['medical'],
          teamId,
          taskId,
          version: 2,
        },
      ],
      teams: [
        {
          teamId,
          incidentId: INCIDENT_ID,
          name: 'Alpha',
          leaderParticipationId: P1,
          supervisionMode: 'team-leader',
          invitations: [],
          createdAt: '2026-11-28T09:00:00.000Z',
          version: 2,
        },
      ],
      tasks: [
        {
          taskId,
          incidentId: INCIDENT_ID,
          name: 'North ridge',
          type: 'area-scan',
          sweepWidthM: 30,
          state: 'created',
          extendsBeyondSearchArea: false,
          queue: { reason: 'unassigned', since: '2026-11-28T09:00:00.000Z' },
          assignments: [],
          createdAt: '2026-11-28T09:00:00.000Z',
          createdBy: 'user-1',
          version: 2,
        },
      ],
    });
    expect(withSnapshot.teamIds).toEqual([teamId]);
    expect(withSnapshot.taskIds).toEqual([taskId]);
    expect(withSnapshot.participants[P1]?.summary?.qualifications).toEqual(['medical']);

    // Newer versions update in place without duplicating ids.
    const teamUpdated = applyMessage(withSnapshot, {
      type: 'team.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 20,
      time: '2026-11-28T09:01:00.000Z',
      data: {
        ...withSnapshot.teams[teamId]!,
        supervisionMode: 'c2',
        version: 3,
      },
    });
    expect(teamUpdated.teamIds).toEqual([teamId]);
    expect(teamUpdated.teams[teamId]?.supervisionMode).toBe('c2');

    // Older team version is ignored (AC 2).
    const staleTeam = applyMessage(teamUpdated, {
      type: 'team.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 21,
      time: '2026-11-28T09:01:05.000Z',
      data: {
        ...withSnapshot.teams[teamId]!,
        name: 'Stale Alpha',
        version: 1,
      },
    });
    expect(staleTeam).toBe(teamUpdated);

    // Newer task version updates; older task version is ignored (AC 2).
    const taskUpdated = applyMessage(teamUpdated, {
      type: 'task.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 22,
      time: '2026-11-28T09:02:00.000Z',
      data: {
        ...teamUpdated.tasks[taskId]!,
        state: 'in-progress',
        version: 4,
      },
    });
    expect(taskUpdated.tasks[taskId]?.state).toBe('in-progress');
    const staleTask = applyMessage(taskUpdated, {
      type: 'task.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 23,
      time: '2026-11-28T09:02:05.000Z',
      data: {
        ...taskUpdated.tasks[taskId]!,
        state: 'created',
        version: 3,
      },
    });
    expect(staleTask).toBe(taskUpdated);

    // Older participant version is ignored; newer participant updates v0.7 fields.
    const staleParticipant = applyMessage(taskUpdated, {
      type: 'participant.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 24,
      time: '2026-11-28T09:02:10.000Z',
      data: { ...summary(P1, 'Old Name'), version: 1 },
    });
    expect(staleParticipant).toBe(taskUpdated);

    const accountedParticipant = applyMessage(taskUpdated, {
      type: 'participant.upserted.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 25,
      time: '2026-11-28T09:03:00.000Z',
      data: {
        ...summary(P1, 'Searcher 01'),
        state: 'removed',
        endReason: 'removed',
        isAccountedFor: true,
        qualifications: ['medical'],
        version: 3,
      },
    });
    expect(accountedParticipant.participants[P1]?.summary?.endReason).toBe('removed');
    expect(accountedParticipant.participants[P1]?.summary?.isAccountedFor).toBe(true);

    // Per-task coverage stats are stored from coverage.updated.v1.
    const withTaskStats = applyMessage(accountedParticipant, {
      type: 'coverage.updated.v1',
      incidentId: INCIDENT_ID,
      stream: 'coverage',
      seq: 1,
      time: '2026-11-28T09:04:00.000Z',
      data: {
        upserted: [],
        removedItemIds: [],
        stats: {
          searchArea: { coveredPct: 10, lowAccuracySharePct: 0 },
          tasks: [{ taskId, coveredPct: 42.5, lowAccuracySharePct: 2.5 }],
          isEstimate: true,
        },
      },
    });
    expect(withTaskStats.coverage?.stats.tasks).toEqual([
      { taskId, coveredPct: 42.5, lowAccuracySharePct: 2.5 },
    ]);
  });
});
