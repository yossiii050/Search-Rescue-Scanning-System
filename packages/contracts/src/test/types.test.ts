import { test } from 'node:test';
import assert from 'node:assert/strict';
import type {
  AnyLiveMessage,
  IncidentSummary,
  PriorityEvent,
  TelemetrySnapshotItem,
} from '../index.js';

const incidentId = '0b8f4f0a-5f0e-4c2b-9d7e-1a2b3c4d5e01';
const participationId = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02';
const time = '2026-11-25T08:15:31.500Z';

const positions: AnyLiveMessage = {
  type: 'participant.positions.v1',
  incidentId,
  stream: 'telemetry',
  seq: 1,
  time,
  data: {
    items: [
      {
        participationId,
        lat: 31.0107,
        lon: 34.9506,
        horizontalAccuracyM: 6.5,
        deviceTime: time,
        receivedAt: time,
        lowAccuracy: false,
        sourceType: 'phone',
      },
    ],
  },
};

// The message type discriminates the union: data is narrowed per case.
function describe(message: AnyLiveMessage): string {
  switch (message.type) {
    case 'participant.positions.v1':
      return `positions:${message.data.items.length}`;
    case 'participant.comm-status.v1':
      return `comm:${message.data.commStatus}`;
    case 'coverage.updated.v1':
      return `coverage:${message.data.upserted.length}`;
    case 'coverage.gaps.v1':
      return `gaps:${message.data.isEstimate}`;
    case 'participant.upserted.v1':
      return `participant:${message.data.displayName}`;
    case 'incident.updated.v1':
      return `incident:${message.data.searchAreaShape.type}`;
    case 'stream.resync-required.v1':
      return `resync:${message.data.stream}`;
    case 'subject.updated.v1':
      return `subject:${message.data.displayLabel}`;
    case 'reference-point.upserted.v1':
      return `reference-point:${message.data.type}`;
    case 'log.entry-added.v1':
      return `log:${message.data.logSeq}`;
    case 'team.upserted.v1':
      return `team:${message.data.name}`;
    case 'task.upserted.v1':
      return `task:${message.data.assignments.length}`;
    case 'alert.upserted.v1':
      return `alert:${message.data.level}`;
    case 'broadcast.upserted.v1':
      return `broadcast:${message.data.recipients.length}`;
    case 'alerts.summary-changed.v1':
      return `alerts-summary:${message.data.incidentId}`;
  }
}

test('generated types are usable: discriminated union narrows by message type', () => {
  assert.equal(describe(positions), 'positions:1');
});

test('a telemetry snapshot item may omit the position (OQ-005)', () => {
  const item: TelemetrySnapshotItem = { participationId, commStatus: 'no-comms' };
  assert.equal(item.position, undefined);
});

// Each @ts-expect-error line below must be a compile error. If the generated types became too loose
// (for example `any`), the directive itself fails the build.
test('generated types reject what the contracts reject', () => {
  // @ts-expect-error a positions message cannot be on the coverage stream
  const wrongStream: AnyLiveMessage = { ...positions, stream: 'coverage' };

  // @ts-expect-error IncidentSummary requires searchAreaShape (OQ-004)
  const noShape: IncidentSummary = {
    incidentId,
    name: 'x',
    mode: 'exercise',
    state: 'open',
    primaryReferencePoint: { lat: 31, lon: 35 },
    searchArea: {
      type: 'Polygon',
      coordinates: [
        [
          [35, 31],
          [35.1, 31],
          [35.1, 31.1],
          [35, 31],
        ],
      ],
    },
    version: 1,
  };

  // @ts-expect-error the control stream carries no seq
  const controlWithSeq: AnyLiveMessage = {
    type: 'stream.resync-required.v1',
    incidentId,
    stream: 'control',
    seq: 1,
    time,
    data: { stream: 'telemetry', reasonCode: 'stream.gap-detected' },
  };

  // @ts-expect-error false-alarm-cancel requires its payload with cancelsEventId
  const cancelWithoutPayload: PriorityEvent = {
    type: 'false-alarm-cancel',
    eventId: incidentId,
    participationId,
    sourceId: 's',
    sourceType: 'phone',
    deviceTime: time,
  };

  assert.ok([wrongStream, noShape, controlWithSeq, cancelWithoutPayload].length === 4);
});
