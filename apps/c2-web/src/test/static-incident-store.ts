import type { IncidentSummary, Team } from '@sar/contracts';
import { createStore } from 'zustand/vanilla';
import type { IncidentState, IncidentStore, Participant } from '../features/incident-state';

export type StaticIncident = 'exercise' | 'real' | 'unknown-mode' | 'loading' | 'failed';

export function incidentSummary(incidentId: string, mode: string): IncidentSummary {
  return {
    incidentId,
    name: 'Test incident',
    mode,
    state: 'open',
    primaryReferencePoint: { lat: 31.01, lon: 34.95 },
    searchArea: { type: 'Point', coordinates: [34.95, 31.01] },
    searchAreaShape: { type: 'circle', radiusM: 500 },
    version: 1,
  };
}

/**
 * An incident store with a fixed state, for component tests that only need to read it.
 * `loading` is a store that has not received the incident yet; `failed` one whose operations stream failed.
 */
export function createStaticIncidentStore(
  incident: StaticIncident,
  incidentId: string,
  participants: readonly Participant[] = [],
  teams: readonly Team[] = [],
): IncidentStore {
  const idle = { status: 'idle', lastSeq: undefined } as const;
  const state: IncidentState = {
    incident:
      incident === 'loading' || incident === 'failed'
        ? undefined
        : incidentSummary(incidentId, incident === 'unknown-mode' ? 'rehearsal' : incident),
    participants: Object.fromEntries(participants.map((p) => [p.participationId, p])),
    participantIds: participants.map((p) => p.participationId),
    referencePoints: {},
    referencePointIds: [],
    subjects: {},
    subjectIds: [],
    teams: Object.fromEntries(teams.map((team) => [team.teamId, team])),
    teamIds: teams.map((team) => team.teamId),
    tasks: {},
    taskIds: [],
    alerts: {},
    alertIds: [],
    liveInfoAlerts: [],
    broadcasts: {},
    broadcastIds: [],
    alertsSummaryHintCount: 0,
    liveLogEntries: [],
    operationsSnapshotCount: 0,
    coverage: undefined,
    openedAt: undefined,
    streams: {
      telemetry: idle,
      operations: incident === 'failed' ? { status: 'failed', lastSeq: undefined } : idle,
      coverage: idle,
    },
  };
  return {
    store: createStore<IncidentState>(() => state),
    start: () => undefined,
    stop: () => undefined,
    resync: () => undefined,
  };
}
