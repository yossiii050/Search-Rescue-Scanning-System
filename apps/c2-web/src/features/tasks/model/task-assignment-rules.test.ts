import type { Assignment, IncidentTask, ParticipantSummary } from '@sar/contracts';
import { describe, expect, test } from 'vitest';
import {
  canAssignTask,
  canCancelAssignment,
  canCloseTask,
  canSuspendTask,
  eligibleIndependentAssignees,
} from './task-assignment-rules';

function summary(id: string, state: string, trustLevel: string): ParticipantSummary {
  return {
    participationId: id,
    displayName: id,
    state,
    trustLevel,
    isSimulated: true,
    version: 1,
  };
}

function task(state: string): IncidentTask {
  return {
    taskId: 't',
    incidentId: 'i',
    name: 'T',
    type: 'area-scan',
    sweepWidthM: 20,
    state,
    extendsBeyondSearchArea: false,
    assignments: [],
    createdAt: '2026-11-28T08:00:00Z',
    createdBy: 'op',
    version: 1,
  };
}

function assignment(state: string): Assignment {
  return {
    assignmentId: 'a',
    assignee: { kind: 'team', id: 'team-1' },
    state,
    assignedAt: '2026-11-28T08:00:00Z',
    assignedBy: 'op',
  };
}

describe('eligibleIndependentAssignees (FR-403 AC 1)', () => {
  test('excludes casual, ended, pending-approval, awaiting-team and participants without a summary', () => {
    const rows = [
      summary('trained-joined', 'joined', 'trained'),
      summary('tl-scanning', 'scanning', 'tl-qualified'),
      summary('casual-joined', 'joined', 'casual'),
      summary('pending', 'pending-approval', 'trained'),
      summary('awaiting', 'awaiting-team', 'trained'),
      summary('out', 'checked-out', 'trained'),
      summary('gone', 'removed', 'trained'),
      summary('refused', 'rejected', 'trained'),
    ];
    const participants: Record<string, { summary?: ParticipantSummary }> = { 'no-summary': {} };
    const ids = ['no-summary', 'missing'];
    for (const row of rows) {
      participants[row.participationId] = { summary: row };
      ids.push(row.participationId);
    }
    expect(eligibleIndependentAssignees(ids, participants).map((s) => s.participationId)).toEqual([
      'trained-joined',
      'tl-scanning',
    ]);
  });
});

describe('task and assignment action rules (FR-403, FR-410, FR-412)', () => {
  test.each([
    ['created', true],
    ['assigned', true],
    ['in-progress', true],
    ['reported', true],
    ['closed', false],
    ['suspended', false],
  ])('canAssignTask and canSuspendTask for %s are %s', (state, expected) => {
    expect(canAssignTask(task(state))).toBe(expected);
    expect(canSuspendTask(task(state))).toBe(expected);
  });

  test.each([
    ['created', false],
    ['accepted', false],
    ['reported', true],
    ['closed', false],
    ['suspended', false],
  ])('canCloseTask for %s is %s', (state, expected) => {
    expect(canCloseTask(task(state))).toBe(expected);
  });

  test.each([
    ['waiting', 'assigned', true],
    ['offered', 'assigned', true],
    ['accepted', 'accepted', true],
    ['rejected', 'created', false],
    ['reported', 'reported', false],
    ['ended', 'created', false],
    ['offered', 'suspended', false],
    ['offered', 'closed', false],
  ])('canCancelAssignment for %s in a %s task is %s', (assignmentState, taskState, expected) => {
    expect(canCancelAssignment(task(taskState), assignment(assignmentState))).toBe(expected);
  });
});
