import {
  validateFixture,
  type AnyLiveMessage,
  type CoverageItem,
  type CoverageSnapshot,
  type MockFixture,
} from '@sar/contracts';
import { describe, expect, test } from 'vitest';
import {
  INCIDENT_ID,
  P1,
  P2,
  TASK_1,
  TEAM_1,
  baseFixture,
  commStatusMessage,
  incidentUpdatedMessage,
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
import { readRepoJson } from '../../test/repo-files';
import { formatStrictTime, rebaseFixture } from './rebase-fixture';

const DAY_MS = 24 * 60 * 60 * 1000;
const COVERAGE_ITEM_ID = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e07';

function coverageItem(fromTime: string, toTime: string): CoverageItem {
  return {
    itemId: COVERAGE_ITEM_ID,
    participationId: P1,
    sourceType: 'simulator',
    type: 'area',
    depth: 'thorough',
    quality: 'normal',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [34.9501, 31.0102],
          [34.9511, 31.0102],
          [34.9511, 31.0112],
          [34.9501, 31.0112],
          [34.9501, 31.0102],
        ],
      ],
    },
    fromTime,
    toTime,
  };
}

function coverageSnapshot(items: CoverageItem[]): CoverageSnapshot {
  return {
    asOfSeq: 0,
    items,
    stats: {
      searchArea: { coveredPct: 5, lowAccuracySharePct: 0.5 },
      tasks: [],
      isEstimate: true,
    },
  };
}

function fullOldFixture(): MockFixture {
  const base = baseFixture(
    [
      {
        offsetMs: 0,
        message: {
          ...positionsMessage(1, {
            ...position(P1, 31.011),
            deviceTime: '2026-10-01T07:59:59.200Z',
            receivedAt: '2026-10-01T07:59:59.800Z',
          }),
          time: '2026-10-01T08:00:00.000Z',
        },
      },
      {
        offsetMs: 500,
        message: {
          ...commStatusMessage(2, P2, 'no-comms'),
          time: '2026-10-01T08:00:00.500Z',
          data: {
            participationId: P2,
            commStatus: 'no-comms',
            lastDataReceivedAt: '2026-10-01T07:59:45.000Z',
          },
        } as AnyLiveMessage,
      },
      {
        offsetMs: 1000,
        message: {
          type: 'coverage.updated.v1',
          incidentId: INCIDENT_ID,
          stream: 'coverage',
          seq: 1,
          time: '2026-10-01T08:00:01.000Z',
          data: {
            upserted: [coverageItem('2026-10-01T07:59:50.000Z', '2026-10-01T08:00:00.250Z')],
            removedItemIds: [],
            stats: {
              searchArea: { coveredPct: 6.2, lowAccuracySharePct: 0.4 },
              tasks: [],
              isEstimate: true,
            },
          },
        },
      },
      {
        offsetMs: 1500,
        message: {
          ...participantUpsertedMessage(1, summary(P1, 'Searcher 01 updated')),
          time: '2026-10-01T08:00:01.500Z',
        },
      },
      {
        offsetMs: 2000,
        message: {
          ...incidentUpdatedMessage(2, baseFixture().snapshots.operations.incident),
          time: '2026-10-01T08:00:02.000Z',
        },
      },
      {
        offsetMs: 2500,
        message: {
          ...resyncRequiredMessage('telemetry'),
          time: '2026-10-01T08:00:02.500Z',
        },
      },
    ],
    [
      {
        participationId: P1,
        commStatus: 'ok',
        lastDataReceivedAt: '2026-10-01T07:59:57.500Z',
        position: {
          ...position(P1, 31.01),
          deviceTime: '2026-10-01T07:59:57.000Z',
          receivedAt: '2026-10-01T07:59:57.500Z',
        },
      },
      {
        participationId: P2,
        commStatus: 'ok',
      },
    ],
  );
  return {
    ...base,
    snapshots: {
      ...base.snapshots,
      coverage: coverageSnapshot([
        coverageItem('2026-10-01T07:55:00.000Z', '2026-10-01T07:59:56.000Z'),
      ]),
    },
  };
}

describe('rebaseFixture (ICD-002 section 6)', () => {
  test('shifts every time value in snapshots and messages by playbackStart - T0 without mutating the input', () => {
    const input = fullOldFixture();
    expect(validateFixture(input).ok).toBe(true);
    const before = structuredClone(input);

    const playbackStart = Date.parse('2026-11-25T14:30:00.000Z');
    const rebased = rebaseFixture(input, playbackStart);

    // Input is untouched; output remains a valid contract fixture.
    expect(input).toEqual(before);
    expect(validateFixture(rebased).ok).toBe(true);

    // Telemetry snapshot times shifted by playbackStart - 2026-10-01T08:00:00.000Z.
    const snapP1 = rebased.snapshots.telemetry.participants[0];
    expect(snapP1?.lastDataReceivedAt).toBe('2026-11-25T14:29:57.500Z');
    expect(snapP1?.position?.deviceTime).toBe('2026-11-25T14:29:57.000Z');
    expect(snapP1?.position?.receivedAt).toBe('2026-11-25T14:29:57.500Z');

    // Optional fields that were absent remain absent.
    const snapP2 = rebased.snapshots.telemetry.participants[1];
    expect(snapP2 && 'position' in snapP2).toBe(false);
    expect(snapP2 && 'lastDataReceivedAt' in snapP2).toBe(false);

    // Coverage snapshot times shifted.
    const snapCov = rebased.snapshots.coverage?.items[0];
    expect(snapCov?.fromTime).toBe('2026-11-25T14:25:00.000Z');
    expect(snapCov?.toTime).toBe('2026-11-25T14:29:56.000Z');

    // Message envelopes, payload times, and preserved offsetMs.
    expect(rebased.messages.map((m) => m.offsetMs)).toEqual([0, 500, 1000, 1500, 2000, 2500]);

    const m0 = rebased.messages[0]?.message;
    expect(m0?.time).toBe('2026-11-25T14:30:00.000Z');
    if (m0?.type === 'participant.positions.v1') {
      expect(m0.data.items[0].deviceTime).toBe('2026-11-25T14:29:59.200Z');
      expect(m0.data.items[0].receivedAt).toBe('2026-11-25T14:29:59.800Z');
    } else {
      expect.unreachable();
    }

    const m1 = rebased.messages[1]?.message;
    expect(m1?.time).toBe('2026-11-25T14:30:00.500Z');
    if (m1?.type === 'participant.comm-status.v1') {
      expect(m1.data.lastDataReceivedAt).toBe('2026-11-25T14:29:45.000Z');
    } else {
      expect.unreachable();
    }

    const m2 = rebased.messages[2]?.message;
    expect(m2?.time).toBe('2026-11-25T14:30:01.000Z');
    if (m2?.type === 'coverage.updated.v1') {
      expect(m2.data.upserted[0]?.fromTime).toBe('2026-11-25T14:29:50.000Z');
      expect(m2.data.upserted[0]?.toTime).toBe('2026-11-25T14:30:00.250Z');
    } else {
      expect.unreachable();
    }

    expect(rebased.messages[3]?.message.time).toBe('2026-11-25T14:30:01.500Z');
    expect(rebased.messages[4]?.message.time).toBe('2026-11-25T14:30:02.000Z');
    expect(rebased.messages[5]?.message.time).toBe('2026-11-25T14:30:02.500Z');
  });

  test.each([
    'contracts/examples/c2.MockFixture.minimal.json',
    'packages/contracts/test-fixtures/valid-rich.fixture.json',
  ])('rebased repo fixture %s stays contract-valid', (file) => {
    const fixture = readRepoJson(file) as MockFixture;
    const target = Date.parse('2027-03-15T10:20:30.456Z');
    const rebased = rebaseFixture(fixture, target);
    expect(validateFixture(rebased).ok).toBe(true);
    expect(rebased.messages[0]?.message.time).toBe(formatStrictTime(target));
    expect('coverage' in rebased.snapshots).toBe('coverage' in fixture.snapshots);
  });

  test('for a fixture without messages, uses the latest time in the snapshots as T0', () => {
    const withoutMessages = baseFixture(
      [],
      [
        {
          participationId: P1,
          commStatus: 'ok',
          lastDataReceivedAt: '2026-10-01T08:00:00.000Z',
          position: {
            ...position(P1, 31.01),
            deviceTime: '2026-10-01T07:59:58.000Z',
            receivedAt: '2026-10-01T07:59:59.000Z',
          },
        },
        {
          participationId: P2,
          commStatus: 'no-comms',
          lastDataReceivedAt: '2026-10-01T07:59:40.000Z',
        },
      ],
    );
    expect(validateFixture(withoutMessages).ok).toBe(true);

    const playbackStart = Date.parse('2026-11-25T12:00:00.000Z');
    const rebased = rebaseFixture(withoutMessages, playbackStart);
    expect(validateFixture(rebased).ok).toBe(true);
    expect(rebased.snapshots.telemetry.participants[0]?.lastDataReceivedAt).toBe(
      '2026-11-25T12:00:00.000Z',
    );
    expect(rebased.snapshots.telemetry.participants[0]?.position?.deviceTime).toBe(
      '2026-11-25T11:59:58.000Z',
    );
    expect(rebased.snapshots.telemetry.participants[0]?.position?.receivedAt).toBe(
      '2026-11-25T11:59:59.000Z',
    );
    expect(rebased.snapshots.telemetry.participants[1]?.lastDataReceivedAt).toBe(
      '2026-11-25T11:59:40.000Z',
    );
  });

  test('for a fixture without messages, considers coverage snapshot times when finding T0', () => {
    const base = baseFixture(
      [],
      [
        {
          participationId: P1,
          commStatus: 'ok',
          lastDataReceivedAt: '2026-10-01T08:00:00.000Z',
        },
      ],
    );
    const withLaterCoverage: MockFixture = {
      ...base,
      snapshots: {
        ...base.snapshots,
        coverage: coverageSnapshot([
          coverageItem('2026-10-01T07:59:00.000Z', '2026-10-01T08:00:10.000Z'),
        ]),
      },
    };
    expect(validateFixture(withLaterCoverage).ok).toBe(true);

    const playbackStart = Date.parse('2026-11-25T12:00:00.000Z');
    const rebased = rebaseFixture(withLaterCoverage, playbackStart);
    expect(rebased.snapshots.coverage?.items[0]?.toTime).toBe('2026-11-25T12:00:00.000Z');
    expect(rebased.snapshots.coverage?.items[0]?.fromTime).toBe('2026-11-25T11:58:50.000Z');
    expect(rebased.snapshots.telemetry.participants[0]?.lastDataReceivedAt).toBe(
      '2026-11-25T11:59:50.000Z',
    );
  });

  test('a fixture without messages and without any snapshot timestamps is returned unchanged', () => {
    const empty = baseFixture([], []);
    expect(validateFixture(empty).ok).toBe(true);
    const rebased = rebaseFixture(empty, Date.parse('2026-11-25T12:00:00.000Z'));
    expect(rebased).toEqual(empty);
  });

  test('zero delta returns an identical fixture', () => {
    const input = fullOldFixture();
    const t0 = Date.parse(input.messages[0]!.message.time);
    expect(rebaseFixture(input, t0)).toEqual(input);
  });

  test('shifts envelope time on unknown message types without dropping data', () => {
    const unknown = {
      type: 'future.event.v1',
      incidentId: INCIDENT_ID,
      stream: 'operations',
      seq: 1,
      time: '2026-10-01T08:00:00.000Z',
      data: { code: 'example' },
    } as unknown as AnyLiveMessage;
    const fixture = baseFixture([{ offsetMs: 0, message: unknown }], []);
    const target = Date.parse('2026-10-01T08:00:00.000Z') + 5 * DAY_MS;
    const rebased = rebaseFixture(fixture, target);
    expect(rebased.messages[0]?.message.time).toBe(formatStrictTime(target));
    expect(rebased.messages[0]?.message.data).toEqual({ code: 'example' });
  });

  test('does not throw when a timestamp string cannot be parsed', () => {
    const badOrigin = baseFixture(
      [{ offsetMs: 0, message: { ...resyncRequiredMessage('telemetry'), time: 'not-a-time' } }],
      [],
    );
    expect(rebaseFixture(badOrigin, Date.parse('2026-11-25T12:00:00.000Z'))).toEqual(badOrigin);
  });

  test('rebases coverage snapshot gaps.computedAt and coverage.gaps.v1 messages (ICD-002 v0.3 §4, §5.7)', () => {
    const base = baseFixture(
      [
        {
          offsetMs: 0,
          message: {
            type: 'coverage.gaps.v1',
            incidentId: INCIDENT_ID,
            stream: 'coverage',
            seq: 2,
            time: '2026-10-01T08:00:00.000Z',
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
              computedAt: '2026-10-01T08:00:00.000Z',
              isEstimate: true,
            },
          },
        },
      ],
      [],
    );
    const fixtureWithGaps: MockFixture = {
      ...base,
      snapshots: {
        ...base.snapshots,
        coverage: {
          ...coverageSnapshot([
            coverageItem('2026-10-01T07:55:00.000Z', '2026-10-01T07:59:50.000Z'),
          ]),
          gaps: {
            computedAt: '2026-10-01T07:59:55.000Z',
            isEstimate: true,
          },
        },
      },
    };
    expect(validateFixture(fixtureWithGaps).ok).toBe(true);

    const playbackStart = Date.parse('2026-11-25T12:00:00.000Z');
    const rebased = rebaseFixture(fixtureWithGaps, playbackStart);
    expect(validateFixture(rebased).ok).toBe(true);
    expect(rebased.snapshots.coverage?.gaps?.computedAt).toBe('2026-11-25T11:59:55.000Z');
    const msg = rebased.messages[0]?.message;
    expect(msg?.type).toBe('coverage.gaps.v1');
    if (msg?.type === 'coverage.gaps.v1') {
      expect(msg.time).toBe('2026-11-25T12:00:00.000Z');
      expect(msg.data.computedAt).toBe('2026-11-25T12:00:00.000Z');
    }
  });

  test('for a fixture without messages, considers coverage snapshot gaps.computedAt when finding T0', () => {
    const base = baseFixture([], []);
    const fixtureWithLaterGaps: MockFixture = {
      ...base,
      snapshots: {
        ...base.snapshots,
        coverage: {
          ...coverageSnapshot([
            coverageItem('2026-10-01T07:59:00.000Z', '2026-10-01T08:00:00.000Z'),
          ]),
          gaps: {
            computedAt: '2026-10-01T08:00:20.000Z',
            isEstimate: true,
          },
        },
      },
    };
    expect(validateFixture(fixtureWithLaterGaps).ok).toBe(true);

    const playbackStart = Date.parse('2026-11-25T12:00:00.000Z');
    const rebased = rebaseFixture(fixtureWithLaterGaps, playbackStart);
    expect(rebased.snapshots.coverage?.gaps?.computedAt).toBe('2026-11-25T12:00:00.000Z');
    expect(rebased.snapshots.coverage?.items[0]?.toTime).toBe('2026-11-25T11:59:40.000Z');
  });

  test('rebases timestamps inside operations teams, tasks, team.upserted.v1, and task.upserted.v1 (S6-22)', () => {
    const team = teamFixture(TEAM_1, 'Alpha', {
      leaderMissingSince: '2026-10-01T07:58:00.000Z',
      createdAt: '2026-10-01T07:50:00.000Z',
      invitations: [
        {
          invitationId: '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e41',
          participationId: P2,
          invitedBy: 'user-1',
          invitedAt: '2026-10-01T07:59:00.000Z',
        },
      ],
    });
    const task = taskFixture(TASK_1, 'North ridge', {
      createdAt: '2026-10-01T07:55:00.000Z',
      queue: {
        reason: 'partial-outcome',
        since: '2026-10-01T07:59:30.000Z',
      },
      assignments: [
        {
          assignmentId: '9e1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e61',
          assignee: { kind: 'team', id: TEAM_1 },
          state: 'reported',
          assignedAt: '2026-10-01T07:56:00.000Z',
          assignedBy: 'user-1',
          respondedAt: '2026-10-01T07:56:30.000Z',
          outcome: {
            code: 'partially-completed',
            coveredPct: 40,
            reportedAt: '2026-10-01T07:59:25.000Z',
          },
          endedAt: '2026-10-01T07:59:30.000Z',
          endReason: 'reported',
        },
      ],
    });
    const base = baseFixture(
      [
        {
          offsetMs: 0,
          message: {
            ...teamUpsertedMessage(1, team),
            time: '2026-10-01T08:00:00.000Z',
          },
        },
        {
          offsetMs: 500,
          message: {
            ...taskUpsertedMessage(2, task),
            time: '2026-10-01T08:00:00.500Z',
          },
        },
      ],
      [],
    );
    const fixtureWithTeamsAndTasks: MockFixture = {
      ...base,
      snapshots: {
        ...base.snapshots,
        operations: {
          ...base.snapshots.operations,
          teams: [team],
          tasks: [task],
        },
      },
    };
    expect(validateFixture(fixtureWithTeamsAndTasks).ok).toBe(true);

    const playbackStart = Date.parse('2026-11-25T12:00:00.000Z');
    const rebased = rebaseFixture(fixtureWithTeamsAndTasks, playbackStart);
    expect(validateFixture(rebased).ok).toBe(true);

    const snapTeam = rebased.snapshots.operations.teams?.[0];
    expect(snapTeam?.createdAt).toBe('2026-11-25T11:50:00.000Z');
    expect(snapTeam?.leaderMissingSince).toBe('2026-11-25T11:58:00.000Z');
    expect(snapTeam?.invitations[0]?.invitedAt).toBe('2026-11-25T11:59:00.000Z');

    const snapTask = rebased.snapshots.operations.tasks?.[0];
    expect(snapTask?.createdAt).toBe('2026-11-25T11:55:00.000Z');
    expect(snapTask?.queue?.since).toBe('2026-11-25T11:59:30.000Z');
    expect(snapTask?.assignments[0]?.assignedAt).toBe('2026-11-25T11:56:00.000Z');
    expect(snapTask?.assignments[0]?.respondedAt).toBe('2026-11-25T11:56:30.000Z');
    expect(snapTask?.assignments[0]?.outcome?.reportedAt).toBe('2026-11-25T11:59:25.000Z');
    expect(snapTask?.assignments[0]?.endedAt).toBe('2026-11-25T11:59:30.000Z');

    const msg0 = rebased.messages[0]?.message;
    expect(msg0?.type).toBe('team.upserted.v1');
    if (msg0?.type === 'team.upserted.v1') {
      expect(msg0.time).toBe('2026-11-25T12:00:00.000Z');
      expect(msg0.data.leaderMissingSince).toBe('2026-11-25T11:58:00.000Z');
    }
    const msg1 = rebased.messages[1]?.message;
    expect(msg1?.type).toBe('task.upserted.v1');
    if (msg1?.type === 'task.upserted.v1') {
      expect(msg1.time).toBe('2026-11-25T12:00:00.500Z');
      expect(msg1.data.queue?.since).toBe('2026-11-25T11:59:30.000Z');
    }
  });
});
