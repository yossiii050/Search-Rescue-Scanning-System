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
  summary,
  taskFixture,
  teamFixture,
} from '../../test/fixture-builders';
import { incidentSummary } from '../../test/static-incident-store';
import type { IncidentState } from './create-incident-store';
import {
  selectMembersByTeam,
  selectTask,
  selectTaskCoverage,
  selectTaskCoverageById,
  selectTaskIds,
  selectTaskQueue,
  selectTasks,
  selectTasksByState,
  selectTeam,
  selectTeamIds,
  selectTeamMembers,
  selectTeams,
  type TaskCoverageStat,
} from './index';

const idle = { status: 'idle', lastSeq: undefined } as const;

function makeState(): IncidentState {
  const alpha = teamFixture(TEAM_1, 'Alpha', { leaderParticipationId: P1 });
  const bravo = teamFixture(TEAM_2, 'Bravo');
  const task1 = taskFixture(TASK_1, 'North ridge', {
    state: 'reported',
    queue: { reason: 'partial-outcome', since: '2026-11-28T09:10:00.000Z' },
  });
  const task2 = taskFixture(TASK_2, 'South valley', {
    state: 'created',
    queue: { reason: 'unassigned', since: '2026-11-28T09:05:00.000Z' },
  });
  const task3 = taskFixture('9d1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e53', 'East creek', {
    state: 'in-progress',
    queue: undefined,
  });

  return {
    incident: incidentSummary(INCIDENT_ID, 'exercise'),
    participants: {
      [P1]: {
        participationId: P1,
        summary: { ...summary(P1, 'Leader 1'), state: 'scanning', teamId: TEAM_1 },
      },
      [P2]: {
        participationId: P2,
        summary: { ...summary(P2, 'Member 2'), state: 'joined', teamId: TEAM_1 },
      },
      [P3]: {
        // Terminal participant must not appear as a current team member (ADR-0024 rule 2).
        participationId: P3,
        summary: { ...summary(P3, 'Checked out 3'), state: 'checked-out', teamId: TEAM_1 },
      },
    },
    participantIds: [P1, P2, P3],
    referencePoints: {},
    referencePointIds: [],
    subjects: {},
    subjectIds: [],
    teams: { [TEAM_1]: alpha, [TEAM_2]: bravo },
    teamIds: [TEAM_1, TEAM_2],
    tasks: { [TASK_1]: task1, [TASK_2]: task2, [task3.taskId]: task3 },
    taskIds: [TASK_1, TASK_2, task3.taskId],
    alerts: {},
    alertIds: [],
    liveInfoAlerts: [],
    broadcasts: {},
    broadcastIds: [],
    alertsSummaryHintCount: 0,
    liveLogEntries: [],
    operationsSnapshotCount: 1,
    coverage: {
      items: {},
      stats: {
        searchArea: { coveredPct: 25, lowAccuracySharePct: 2 },
        tasks: [{ taskId: TASK_1, coveredPct: 68.5, lowAccuracySharePct: 4 }],
        isEstimate: true,
      },
    },
    streams: { telemetry: idle, operations: idle, coverage: idle },
  };
}

describe('incident-state Sprint 6 selectors (S6-22 AC 3)', () => {
  test('selects teams, team ids, tasks, and task ids directly', () => {
    const state = makeState();
    expect(selectTeamIds(state)).toEqual([TEAM_1, TEAM_2]);
    expect(selectTeams(state)[TEAM_1]?.name).toBe('Alpha');
    expect(selectTeam(TEAM_2)(state)?.name).toBe('Bravo');
    expect(selectTaskIds(state)).toHaveLength(3);
    expect(selectTasks(state)[TASK_1]?.name).toBe('North ridge');
    expect(selectTask(TASK_2)(state)?.name).toBe('South valley');
  });

  test('selectMembersByTeam and selectTeamMembers return non-terminal members with stable references', () => {
    const state = makeState();
    const byTeam1 = selectMembersByTeam(state);
    const byTeam2 = selectMembersByTeam(state);
    expect(byTeam1).toBe(byTeam2);
    expect(selectTeamMembers(TEAM_1)(state).map((p) => p.participationId)).toEqual([P1, P2]);
    expect(selectTeamMembers(TEAM_2)(state)).toEqual([]);
    expect(selectTeamMembers(TEAM_2)(state)).toBe(selectTeamMembers(TEAM_2)(state));
  });

  test('selectTaskQueue returns only queued tasks sorted oldest-first by queue.since, with stable references', () => {
    const state = makeState();
    const queue1 = selectTaskQueue(state);
    const queue2 = selectTaskQueue(state);
    expect(queue1).toBe(queue2);
    expect(queue1.map((t) => t.taskId)).toEqual([TASK_2, TASK_1]);
  });

  test('selectTasksByState filters tasks by state code with stable references', () => {
    const state = makeState();
    const created1 = selectTasksByState('created')(state);
    const created2 = selectTasksByState('created')(state);
    expect(created1).toBe(created2);
    expect(created1.map((t) => t.taskId)).toEqual([TASK_2]);
    expect(selectTasksByState('in-progress')(state)).toHaveLength(1);
    expect(selectTasksByState('suspended')(state)).toEqual([]);
  });

  test('selectTaskCoverageById and selectTaskCoverage expose per-task coverage stats', () => {
    const state = makeState();
    const byId = selectTaskCoverageById(state);
    expect(byId).toBe(selectTaskCoverageById(state));
    const stat: TaskCoverageStat | undefined = selectTaskCoverage(TASK_1)(state);
    expect(stat).toEqual({ taskId: TASK_1, coveredPct: 68.5, lowAccuracySharePct: 4 });
    expect(selectTaskCoverage(TASK_2)(state)).toBeUndefined();
  });
});
