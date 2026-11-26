import type {
  AnyLiveMessage,
  CoverageGaps,
  CoverageItem,
  CoverageSnapshot,
  MockFixture,
  ParticipantPosition,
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
