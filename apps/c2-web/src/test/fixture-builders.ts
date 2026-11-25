import type {
  AnyLiveMessage,
  IncidentSummary,
  MockFixture,
  ParticipantPosition,
  ParticipantSummary,
  TelemetrySnapshotItem,
} from '@sar/contracts';
import { incidentSummary } from './static-incident-store';

export const INCIDENT_ID = '0b8f4f0a-5f0e-4c2b-9d7e-1a2b3c4d5e01';
export const P1 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a01';
export const P2 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a02';
export const P3 = '7d3f9c1e-2a4b-4e6f-8a9b-0c1d2e3f4a03';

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
