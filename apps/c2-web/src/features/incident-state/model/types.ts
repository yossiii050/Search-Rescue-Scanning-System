import type {
  Alert,
  Broadcast,
  CoverageGaps,
  CoverageItem,
  CoverageStats,
  IncidentSummary,
  IncidentTask,
  LogEntry,
  ParticipantPosition,
  ParticipantSummary,
  ReferencePoint,
  Subject,
  Team,
} from '@sar/contracts';

/**
 * A participant as the C2 knows it, assembled from two streams: `operations` owns the summary,
 * `telemetry` owns the rest (conventions §4 rule 1). Every field after `participationId` can be
 * absent: a participant without a `position` is listed but not drawn (ICD-002 section 4.1).
 */
export interface Participant {
  participationId: string;
  summary?: ParticipantSummary;
  commStatus?: string;
  lastDataReceivedAt?: string;
  sourceFlags?: readonly string[];
  position?: ParticipantPosition;
}

export interface CoverageState {
  items: Readonly<Record<string, CoverageItem>>;
  stats: CoverageStats;
  /** Uncovered portion of the search area (ICD-002 §4, §5.7). Absent until the first gaps computation. */
  gaps?: CoverageGaps;
}

/** Everything the snapshots and deltas describe (no sequencing information). Never holds sensitive subject fields (ADR-0022). */
export interface IncidentData {
  incident: IncidentSummary | undefined;
  participants: Readonly<Record<string, Participant>>;
  /** Ids in first-seen order; the array is replaced only when the set of participants changes. */
  participantIds: readonly string[];
  referencePoints: Readonly<Record<string, ReferencePoint>>;
  /** Reference point ids in snapshot/arrival order. */
  referencePointIds: readonly string[];
  /** Non-sensitive subject fields at caller's tier (ICD-002 §4.2, ADR-0022). */
  subjects: Readonly<Record<string, Subject>>;
  /** Subject ids in snapshot/arrival order. */
  subjectIds: readonly string[];
  /** Teams of the incident (ICD-002 v0.7 §4, §5.12, ADR-0024). */
  teams: Readonly<Record<string, Team>>;
  /** Team ids in snapshot/arrival order. */
  teamIds: readonly string[];
  /** Tasks of the incident, including closed and suspended (ICD-002 v0.7 §4, §5.13, ADR-0024). */
  tasks: Readonly<Record<string, IncidentTask>>;
  /** Task ids in snapshot/arrival order. */
  taskIds: readonly string[];
  /** Alerts of the incident (open plus recently resolved, ICD-002 v0.8 §4, §5.14, ADR-0025). */
  alerts: Readonly<Record<string, Alert>>;
  /** Alert ids in snapshot/arrival order. */
  alertIds: readonly string[];
  /** Info alerts received live via `alert.upserted.v1` (never populated from snapshots, ICD-002 §5.14 rule 4). */
  liveInfoAlerts: readonly Alert[];
  /** Critical broadcasts of the incident (ICD-002 v0.8 §4, §5.15, ADR-0025). */
  broadcasts: Readonly<Record<string, Broadcast>>;
  /** Broadcast ids in snapshot/arrival order. */
  broadcastIds: readonly string[];
  /** Monotonic count of `alerts.summary-changed.v1` control hints received (ICD-002 §5.16). */
  alertsSummaryHintCount: number;
  /** Live log entries received since the latest operations snapshot (ICD-002 §5.11). */
  liveLogEntries: readonly LogEntry[];
  /** Monotonic count of applied operations snapshots; used by EventLogPanel to reload after resync. */
  operationsSnapshotCount: number;
  coverage: CoverageState | undefined;
}

export const EMPTY_INCIDENT_DATA: IncidentData = {
  incident: undefined,
  participants: {},
  participantIds: [],
  referencePoints: {},
  referencePointIds: [],
  subjects: {},
  subjectIds: [],
  teams: {},
  teamIds: [],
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
};
