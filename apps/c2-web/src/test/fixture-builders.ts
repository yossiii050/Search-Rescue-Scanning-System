import type {
  AnyLiveMessage,
  IncidentSummary,
  IncidentTask,
  MockFixture,
  ParticipantPosition,
  ParticipantSummary,
  Team,
  TelemetrySnapshotItem,
} from '@sar/contracts';
import { incidentSummary } from './static-incident-store';

export const INCIDENT_ID = '0b8f4f0a-5f0e-4c2b-9d7e-1a2b3c4d5e01';
export const P1 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a01';
export const P2 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02';
export const P3 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a03';
export const TEAM_1 = '7b1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e31';
export const TEAM_2 = '7b1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e32';
export const TASK_1 = '9d1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e51';
export const TASK_2 = '9d1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e52';

const TIME = '2026-11-25T08:15:31.500Z';

export function position(participationId: string, lat: number, lon = 34.95): ParticipantPosition {
  return {
    participationId,
    lat,
    lon,
    horizontalAccuracyM: 5,
    deviceTime: TIME,
    receivedAt: TIME,
    lowAccuracy: false,
    sourceType: 'phone',
  };
}

export function summary(participationId: string, displayName: string): ParticipantSummary {
  return {
    participationId,
    displayName,
    state: 'scanning',
    trustLevel: 'trained',
    isSimulated: true,
    version: 1,
  };
}

export function teamFixture(teamId: string, name: string, overrides: Partial<Team> = {}): Team {
  return {
    teamId,
    incidentId: INCIDENT_ID,
    name,
    supervisionMode: 'team-leader',
    invitations: [],
    createdAt: TIME,
    version: 1,
    ...overrides,
  };
}

export function taskFixture(
  taskId: string,
  name: string,
  overrides: Partial<IncidentTask> = {},
): IncidentTask {
  return {
    taskId,
    incidentId: INCIDENT_ID,
    name,
    type: 'area-scan',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [34.95, 31.01],
          [34.952, 31.01],
          [34.952, 31.012],
          [34.95, 31.012],
          [34.95, 31.01],
        ],
      ],
    },
    sweepWidthM: 30,
    state: 'created',
    extendsBeyondSearchArea: false,
    queue: { reason: 'unassigned', since: TIME },
    assignments: [],
    createdAt: TIME,
    createdBy: 'user-1',
    version: 1,
    ...overrides,
  };
}

/** The generated message types intersect `data` with `Record<string, unknown>`, which interfaces do not satisfy. */
const asMessage = (message: object): AnyLiveMessage => message as unknown as AnyLiveMessage;

export const positionsMessage = (
  seq: number,
  ...items: [ParticipantPosition, ...ParticipantPosition[]]
): AnyLiveMessage =>
  asMessage({
    type: 'participant.positions.v1',
    incidentId: INCIDENT_ID,
    stream: 'telemetry',
    seq,
    time: TIME,
    data: { items },
  });

export const commStatusMessage = (
  seq: number,
  participationId: string,
  commStatus: string,
): AnyLiveMessage =>
  asMessage({
    type: 'participant.comm-status.v1',
    incidentId: INCIDENT_ID,
    stream: 'telemetry',
    seq,
    time: TIME,
    data: { participationId, commStatus, lastDataReceivedAt: TIME },
  });

export const participantUpsertedMessage = (
  seq: number,
  value: ParticipantSummary,
): AnyLiveMessage =>
  asMessage({
    type: 'participant.upserted.v1',
    incidentId: INCIDENT_ID,
    stream: 'operations',
    seq,
    time: TIME,
    data: value,
  });

export const teamUpsertedMessage = (seq: number, value: Team): AnyLiveMessage =>
  asMessage({
    type: 'team.upserted.v1',
    incidentId: INCIDENT_ID,
    stream: 'operations',
    seq,
    time: TIME,
    data: value,
  });

export const taskUpsertedMessage = (seq: number, value: IncidentTask): AnyLiveMessage =>
  asMessage({
    type: 'task.upserted.v1',
    incidentId: INCIDENT_ID,
    stream: 'operations',
    seq,
    time: TIME,
    data: value,
  });

export const incidentUpdatedMessage = (seq: number, value: IncidentSummary): AnyLiveMessage =>
  asMessage({
    type: 'incident.updated.v1',
    incidentId: INCIDENT_ID,
    stream: 'operations',
    seq,
    time: TIME,
    data: value,
  });

export const resyncRequiredMessage = (stream: string): AnyLiveMessage =>
  asMessage({
    type: 'stream.resync-required.v1',
    incidentId: INCIDENT_ID,
    stream: 'control',
    time: TIME,
    data: { stream, reasonCode: 'server.restarted' },
  });

/**
 * A fixture with three participants: P1 has a position in the snapshot, P2 is listed in both
 * snapshots without a position (ICD-002 section 4.1), P3 only in the operations snapshot.
 */
export function baseFixture(
  messages: MockFixture['messages'] = [],
  telemetryItems: TelemetrySnapshotItem[] = [
    { participationId: P1, commStatus: 'ok', position: position(P1, 31.01) },
    { participationId: P2, commStatus: 'ok' },
  ],
): MockFixture {
  return {
    fixtureVersion: '1',
    incidentId: INCIDENT_ID,
    snapshots: {
      telemetry: { asOfSeq: 0, participants: telemetryItems },
      operations: {
        asOfSeq: 0,
        incident: incidentSummary(INCIDENT_ID, 'exercise'),
        participants: [
          summary(P1, 'Searcher 01'),
          summary(P2, 'Searcher 02'),
          summary(P3, 'Searcher 03'),
        ],
      },
    },
    messages,
  };
}
