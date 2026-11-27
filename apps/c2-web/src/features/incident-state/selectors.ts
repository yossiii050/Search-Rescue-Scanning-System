import type {
  CoverageGaps,
  CoverageItem,
  CoverageStats,
  IncidentSummary,
  LogEntry,
  ReferencePoint,
  Subject,
} from '@sar/contracts';
import type { FeedStreamStatus } from '../live-feed';
import type { IncidentState } from './create-incident-store';
import type { CoverageState, Participant } from './model/types';

export const selectIncident = (state: IncidentState): IncidentSummary | undefined => state.incident;

/** Whether the incident could not be loaded: the operations stream failed and no incident is held. */
export const selectIncidentLoadFailed = (state: IncidentState): boolean =>
  state.incident === undefined && state.streams.operations.status === 'failed';

export const selectParticipantIds = (state: IncidentState): readonly string[] =>
  state.participantIds;

export const selectParticipants = (state: IncidentState): Readonly<Record<string, Participant>> =>
  state.participants;

/** A selector for one participant; it returns the same object until that participant changes. */
export const selectParticipant =
  (participationId: string) =>
  (state: IncidentState): Participant | undefined =>
    state.participants[participationId];

export const selectReferencePoints = (
  state: IncidentState,
): Readonly<Record<string, ReferencePoint>> => state.referencePoints;

export const selectReferencePointIds = (state: IncidentState): readonly string[] =>
  state.referencePointIds;

export const selectSubjects = (state: IncidentState): Readonly<Record<string, Subject>> =>
  state.subjects;

export const selectSubjectIds = (state: IncidentState): readonly string[] => state.subjectIds;

export const selectLiveLogEntries = (state: IncidentState): readonly LogEntry[] =>
  state.liveLogEntries;

export const selectOperationsSnapshotCount = (state: IncidentState): number =>
  state.operationsSnapshotCount;

export const selectCoverage = (state: IncidentState): CoverageState | undefined => state.coverage;

export const selectCoverageItems = (
  state: IncidentState,
): Readonly<Record<string, CoverageItem>> | undefined => state.coverage?.items;

export const selectCoverageStats = (state: IncidentState): CoverageStats | undefined =>
  state.coverage?.stats;

export const selectCoverageGaps = (state: IncidentState): CoverageGaps | undefined =>
  state.coverage?.gaps;

export const selectCoverageStreamStatus = (state: IncidentState): FeedStreamStatus =>
  state.streams.coverage.status;
