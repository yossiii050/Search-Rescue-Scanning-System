import type {
  AnyLiveMessage,
  Assignment,
  CoverageGaps,
  CoverageItem,
  CoverageSnapshot,
  IncidentTask,
  MockFixture,
  OperationsSnapshot,
  ParticipantPosition,
  Team,
  TelemetrySnapshot,
  TelemetrySnapshotItem,
  Time,
} from '@sar/contracts';

/** Format epoch milliseconds as strict RFC 3339 UTC with millisecond precision (ICD README "Time"). */
export function formatStrictTime(ms: number): Time {
  return new Date(ms).toISOString();
}

function shiftTime(value: Time, deltaMs: number): Time {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  return formatStrictTime(parsed + deltaMs);
}

function latestSnapshotTimeMs(fixture: MockFixture): number | undefined {
  let latest: number | undefined;
  const consider = (value: Time | undefined) => {
    if (value === undefined) return;
    const ms = Date.parse(value);
    if (!Number.isNaN(ms) && (latest === undefined || ms > latest)) latest = ms;
  };
  for (const item of fixture.snapshots.telemetry.participants) {
    consider(item.lastDataReceivedAt);
    if (item.position !== undefined) {
      consider(item.position.deviceTime);
      consider(item.position.receivedAt);
    }
  }
  for (const team of fixture.snapshots.operations.teams ?? []) {
    consider(team.createdAt);
    consider(team.leaderMissingSince);
    for (const inv of team.invitations) consider(inv.invitedAt);
  }
  for (const task of fixture.snapshots.operations.tasks ?? []) {
    consider(task.createdAt);
    consider(task.closedAt);
    consider(task.suspendedAt);
    consider(task.queue?.since);
    for (const assignment of task.assignments) {
      consider(assignment.assignedAt);
      consider(assignment.respondedAt);
      consider(assignment.endedAt);
      consider(assignment.outcome?.reportedAt);
    }
  }
  for (const item of fixture.snapshots.coverage?.items ?? []) {
    consider(item.fromTime);
    consider(item.toTime);
  }
  consider(fixture.snapshots.coverage?.gaps?.computedAt);
  return latest;
}

/**
 * Reference time `T0` of a fixture (ICD-002 section 6): the `time` of the first message, or the
 * latest time in the snapshots for a fixture without messages.
 */
function fixtureOriginMs(fixture: MockFixture): number | undefined {
  const first = fixture.messages[0];
  if (first !== undefined) {
    const ms = Date.parse(first.message.time);
    return Number.isNaN(ms) ? undefined : ms;
  }
  return latestSnapshotTimeMs(fixture);
}

function shiftPosition(position: ParticipantPosition, deltaMs: number): ParticipantPosition {
  return {
    ...position,
    deviceTime: shiftTime(position.deviceTime, deltaMs),
    receivedAt: shiftTime(position.receivedAt, deltaMs),
  };
}

function shiftTelemetryItem(item: TelemetrySnapshotItem, deltaMs: number): TelemetrySnapshotItem {
  const next: TelemetrySnapshotItem = { ...item };
  if (item.lastDataReceivedAt !== undefined) {
    next.lastDataReceivedAt = shiftTime(item.lastDataReceivedAt, deltaMs);
  }
  if (item.position !== undefined) {
    next.position = shiftPosition(item.position, deltaMs);
  }
  return next;
}

function shiftTelemetrySnapshot(snapshot: TelemetrySnapshot, deltaMs: number): TelemetrySnapshot {
  return {
    ...snapshot,
    participants: snapshot.participants.map((item) => shiftTelemetryItem(item, deltaMs)),
  };
}

function shiftTeam(team: Team, deltaMs: number): Team {
  return {
    ...team,
    createdAt: shiftTime(team.createdAt, deltaMs),
    ...(team.leaderMissingSince === undefined
      ? {}
      : { leaderMissingSince: shiftTime(team.leaderMissingSince, deltaMs) }),
    invitations: team.invitations.map((inv) => ({
      ...inv,
      invitedAt: shiftTime(inv.invitedAt, deltaMs),
    })),
  };
}

function shiftAssignment(assignment: Assignment, deltaMs: number): Assignment {
  return {
    ...assignment,
    assignedAt: shiftTime(assignment.assignedAt, deltaMs),
    ...(assignment.respondedAt === undefined
      ? {}
      : { respondedAt: shiftTime(assignment.respondedAt, deltaMs) }),
    ...(assignment.endedAt === undefined
      ? {}
      : { endedAt: shiftTime(assignment.endedAt, deltaMs) }),
    ...(assignment.outcome === undefined
      ? {}
      : {
          outcome: {
            ...assignment.outcome,
            reportedAt: shiftTime(assignment.outcome.reportedAt, deltaMs),
          },
        }),
  };
}

function shiftTask(task: IncidentTask, deltaMs: number): IncidentTask {
  return {
    ...task,
    createdAt: shiftTime(task.createdAt, deltaMs),
    ...(task.closedAt === undefined ? {} : { closedAt: shiftTime(task.closedAt, deltaMs) }),
    ...(task.suspendedAt === undefined
      ? {}
      : { suspendedAt: shiftTime(task.suspendedAt, deltaMs) }),
    ...(task.queue === undefined
      ? {}
      : { queue: { ...task.queue, since: shiftTime(task.queue.since, deltaMs) } }),
    assignments: task.assignments.map((assignment) => shiftAssignment(assignment, deltaMs)),
  };
}

function shiftOperationsSnapshot(
  snapshot: OperationsSnapshot,
  deltaMs: number,
): OperationsSnapshot {
  if (!snapshot.teams && !snapshot.tasks) return snapshot;
  return {
    ...snapshot,
    ...(snapshot.teams === undefined
      ? {}
      : { teams: snapshot.teams.map((team) => shiftTeam(team, deltaMs)) }),
    ...(snapshot.tasks === undefined
      ? {}
      : { tasks: snapshot.tasks.map((task) => shiftTask(task, deltaMs)) }),
  };
}

function shiftCoverageItem(item: CoverageItem, deltaMs: number): CoverageItem {
  return {
    ...item,
    fromTime: shiftTime(item.fromTime, deltaMs),
    toTime: shiftTime(item.toTime, deltaMs),
  };
}

function shiftCoverageGaps(gaps: CoverageGaps, deltaMs: number): CoverageGaps {
  return {
    ...gaps,
    computedAt: shiftTime(gaps.computedAt, deltaMs),
  };
}

function shiftCoverageSnapshot(snapshot: CoverageSnapshot, deltaMs: number): CoverageSnapshot {
  return {
    ...snapshot,
    items: snapshot.items.map((item) => shiftCoverageItem(item, deltaMs)),
    ...(snapshot.gaps === undefined ? {} : { gaps: shiftCoverageGaps(snapshot.gaps, deltaMs) }),
  };
}

function shiftMessage(message: AnyLiveMessage, deltaMs: number): AnyLiveMessage {
  const time = shiftTime(message.time, deltaMs);
  switch (message.type) {
    case 'participant.positions.v1': {
      const items = message.data.items.map((item) => shiftPosition(item, deltaMs)) as [
        ParticipantPosition,
        ...ParticipantPosition[],
      ];
      return { ...message, time, data: { ...message.data, items } };
    }
    case 'participant.comm-status.v1':
      return {
        ...message,
        time,
        data: {
          ...message.data,
          lastDataReceivedAt: shiftTime(message.data.lastDataReceivedAt, deltaMs),
        },
      };
    case 'coverage.updated.v1':
      return {
        ...message,
        time,
        data: {
          ...message.data,
          upserted: message.data.upserted.map((item) => shiftCoverageItem(item, deltaMs)),
        },
      };
    case 'coverage.gaps.v1':
      return {
        ...message,
        time,
        data: {
          ...message.data,
          computedAt: shiftTime(message.data.computedAt, deltaMs),
        },
      };
    case 'team.upserted.v1':
      return {
        ...message,
        time,
        data: { ...message.data, ...shiftTeam(message.data, deltaMs) },
      };
    case 'task.upserted.v1':
      return {
        ...message,
        time,
        data: { ...message.data, ...shiftTask(message.data, deltaMs) },
      };
    default:
      return { ...message, time };
  }
}

/**
 * Shift every time value in a fixture (snapshots and messages) by `playbackStartMs - T0` without
 * mutating the input (ICD-002 section 6). Relative timing and `offsetMs` are preserved.
 */
export function rebaseFixture(fixture: MockFixture, playbackStartMs: number): MockFixture {
  const originMs = fixtureOriginMs(fixture);
  if (originMs === undefined) return fixture;
  const deltaMs = playbackStartMs - originMs;
  if (deltaMs === 0) return fixture;
  const snapshots: MockFixture['snapshots'] = {
    ...fixture.snapshots,
    telemetry: shiftTelemetrySnapshot(fixture.snapshots.telemetry, deltaMs),
    operations: shiftOperationsSnapshot(fixture.snapshots.operations, deltaMs),
  };
  if (fixture.snapshots.coverage !== undefined) {
    snapshots.coverage = shiftCoverageSnapshot(fixture.snapshots.coverage, deltaMs);
  }
  return {
    ...fixture,
    snapshots,
    messages: fixture.messages.map((entry) => ({
      offsetMs: entry.offsetMs,
      message: shiftMessage(entry.message, deltaMs),
    })),
  };
}
