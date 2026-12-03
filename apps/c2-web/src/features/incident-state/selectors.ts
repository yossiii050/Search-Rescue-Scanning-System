import type {
  Alert,
  Broadcast,
  CoverageGaps,
  CoverageItem,
  CoverageStats,
  IncidentSummary,
  IncidentTask,
  LogEntry,
  ReferencePoint,
  Subject,
  Team,
} from '@sar/contracts';
import type { FeedStreamStatus } from '../live-feed';
import type { IncidentState } from './create-incident-store';
import type { CoverageState, Participant } from './model/types';

export type TaskCoverageStat = CoverageStats['tasks'][number];

const TERMINAL_PARTICIPATION_STATES = new Set<string>(['checked-out', 'removed', 'rejected']);
const EMPTY_PARTICIPANTS: readonly Participant[] = [];
const EMPTY_TASK_STATS: Readonly<Record<string, TaskCoverageStat>> = {};
const INFO_TOAST_MAX_AGE_MS = 60_000;

const membersByTeamCache = new WeakMap<
  IncidentState['participants'],
  Readonly<Record<string, readonly Participant[]>>
>();
const taskQueueCache = new WeakMap<IncidentState['tasks'], readonly IncidentTask[]>();
const tasksByStateCache = new WeakMap<
  IncidentState['tasks'],
  Map<string, readonly IncidentTask[]>
>();
const taskCoverageByIdCache = new WeakMap<
  CoverageStats,
  Readonly<Record<string, TaskCoverageStat>>
>();
const takeoverQueueCache = new WeakMap<IncidentState['alerts'], readonly Alert[]>();
const openCriticalAlertsCache = new WeakMap<IncidentState['alerts'], readonly Alert[]>();
const openCriticalFindingsCache = new WeakMap<IncidentState['alerts'], readonly Alert[]>();
const openWarningsCache = new WeakMap<IncidentState['alerts'], readonly Alert[]>();
const inDistressCache = new WeakMap<IncidentState['alerts'], ReadonlySet<string>>();
const broadcastListCache = new WeakMap<IncidentState['broadcasts'], readonly Broadcast[]>();

/** When the feed reported the incident opened (ISO), if it did. */
export const selectFeedOpenedAt = (state: IncidentState): string | undefined => state.openedAt;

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

export const selectTeams = (state: IncidentState): Readonly<Record<string, Team>> => state.teams;

export const selectTeamIds = (state: IncidentState): readonly string[] => state.teamIds;

export const selectTeam =
  (teamId: string) =>
  (state: IncidentState): Team | undefined =>
    state.teams[teamId];

export const selectTasks = (state: IncidentState): Readonly<Record<string, IncidentTask>> =>
  state.tasks;

export const selectTaskIds = (state: IncidentState): readonly string[] => state.taskIds;

export const selectTask =
  (taskId: string) =>
  (state: IncidentState): IncidentTask | undefined =>
    state.tasks[taskId];

/**
 * Non-terminal members grouped by `teamId` (ADR-0024 rule 2, FR-315). Memoized by `state.participants`
 * reference so `useSyncExternalStore` receives stable arrays.
 */
export function selectMembersByTeam(
  state: IncidentState,
): Readonly<Record<string, readonly Participant[]>> {
  const cached = membersByTeamCache.get(state.participants);
  if (cached) return cached;
  const grouped: Record<string, Participant[]> = {};
  for (const id of state.participantIds) {
    const participant = state.participants[id];
    const summary = participant?.summary;
    if (!participant || !summary?.teamId) continue;
    if (TERMINAL_PARTICIPATION_STATES.has(summary.state)) continue;
    const list = grouped[summary.teamId] ?? (grouped[summary.teamId] = []);
    list.push(participant);
  }
  membersByTeamCache.set(state.participants, grouped);
  return grouped;
}

/** Non-terminal members of a single team (ADR-0024 rule 2, S6-22 AC 3). */
export const selectTeamMembers =
  (teamId: string) =>
  (state: IncidentState): readonly Participant[] =>
    selectMembersByTeam(state)[teamId] ?? EMPTY_PARTICIPANTS;

/**
 * Tasks currently in the C2 attention queue (`task.queue !== undefined`, FR-409), ordered oldest
 * first by `queue.since`. Memoized by `state.tasks` reference.
 */
export function selectTaskQueue(state: IncidentState): readonly IncidentTask[] {
  const cached = taskQueueCache.get(state.tasks);
  if (cached) return cached;
  const queued: IncidentTask[] = [];
  for (const id of state.taskIds) {
    const task = state.tasks[id];
    if (task?.queue) queued.push(task);
  }
  queued.sort((a, b) => {
    const aMs = Date.parse(a.queue?.since ?? '');
    const bMs = Date.parse(b.queue?.since ?? '');
    if (Number.isNaN(aMs) || Number.isNaN(bMs) || aMs === bMs) return 0;
    return aMs - bMs;
  });
  taskQueueCache.set(state.tasks, queued);
  return queued;
}

/** Tasks matching a specific FR-407 state code, memoized per `state.tasks` reference. */
export const selectTasksByState =
  (taskState: string) =>
  (state: IncidentState): readonly IncidentTask[] => {
    let byState = tasksByStateCache.get(state.tasks);
    if (!byState) {
      byState = new Map();
      tasksByStateCache.set(state.tasks, byState);
    }
    const cached = byState.get(taskState);
    if (cached) return cached;
    const matched: IncidentTask[] = [];
    for (const id of state.taskIds) {
      const task = state.tasks[id];
      if (task?.state === taskState) matched.push(task);
    }
    byState.set(taskState, matched);
    return matched;
  };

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

/** Per-task coverage statistics indexed by `taskId` (ICD-002 v0.7 §5.3, FR-608). */
export function selectTaskCoverageById(
  state: IncidentState,
): Readonly<Record<string, TaskCoverageStat>> {
  const stats = state.coverage?.stats;
  if (!stats) return EMPTY_TASK_STATS;
  const cached = taskCoverageByIdCache.get(stats);
  if (cached) return cached;
  const byId: Record<string, TaskCoverageStat> = {};
  for (const entry of stats.tasks) {
    byId[entry.taskId] = entry;
  }
  taskCoverageByIdCache.set(stats, byId);
  return byId;
}

export const selectTaskCoverage =
  (taskId: string) =>
  (state: IncidentState): TaskCoverageStat | undefined =>
    selectTaskCoverageById(state)[taskId];

export const selectCoverageGaps = (state: IncidentState): CoverageGaps | undefined =>
  state.coverage?.gaps;

export const selectCoverageStreamStatus = (state: IncidentState): FeedStreamStatus =>
  state.streams.coverage.status;

function compareByTimeAsc(aTime: string, bTime: string, aId: string, bId: string): number {
  const aMs = Date.parse(aTime);
  const bMs = Date.parse(bTime);
  if (!Number.isNaN(aMs) && !Number.isNaN(bMs) && aMs !== bMs) return aMs - bMs;
  return aId < bId ? -1 : aId > bId ? 1 : 0;
}

function compareByTimeDesc(aTime: string, bTime: string, aId: string, bId: string): number {
  const aMs = Date.parse(aTime);
  const bMs = Date.parse(bTime);
  if (!Number.isNaN(aMs) && !Number.isNaN(bMs) && aMs !== bMs) return bMs - aMs;
  return aId < bId ? -1 : aId > bId ? 1 : 0;
}

export const selectAlerts = (state: IncidentState): Readonly<Record<string, Alert>> => state.alerts;

/**
 * Open, unacknowledged Critical alerts in ascending `raisedAt` order (ICD-002 §5.14 rule 1, FR-802).
 * Memoized by `state.alerts` reference.
 */
export function selectTakeoverQueue(state: IncidentState): readonly Alert[] {
  const cached = takeoverQueueCache.get(state.alerts);
  if (cached) return cached;
  const queue: Alert[] = [];
  for (const id of state.alertIds) {
    const alert = state.alerts[id];
    if (alert?.level === 'critical' && alert.state === 'open' && !alert.acknowledgement) {
      queue.push(alert);
    }
  }
  queue.sort((a, b) => compareByTimeAsc(a.raisedAt, b.raisedAt, a.alertId, b.alertId));
  takeoverQueueCache.set(state.alerts, queue);
  return queue;
}

/** All open Critical alerts (including acknowledged ones awaiting resolution), oldest first. */
export function selectOpenCriticalAlerts(state: IncidentState): readonly Alert[] {
  const cached = openCriticalAlertsCache.get(state.alerts);
  if (cached) return cached;
  const open: Alert[] = [];
  for (const id of state.alertIds) {
    const alert = state.alerts[id];
    if (alert?.level === 'critical' && alert.state === 'open') {
      open.push(alert);
    }
  }
  open.sort((a, b) => compareByTimeAsc(a.raisedAt, b.raisedAt, a.alertId, b.alertId));
  openCriticalAlertsCache.set(state.alerts, open);
  return open;
}

/** Open `critical-finding` alerts for map display and handling (FR-810), newest first. */
export function selectOpenCriticalFindings(state: IncidentState): readonly Alert[] {
  const cached = openCriticalFindingsCache.get(state.alerts);
  if (cached) return cached;
  const findings: Alert[] = [];
  for (const id of state.alertIds) {
    const alert = state.alerts[id];
    if (alert?.type === 'critical-finding' && alert.state === 'open') {
      findings.push(alert);
    }
  }
  findings.sort((a, b) => compareByTimeDesc(a.raisedAt, b.raisedAt, a.alertId, b.alertId));
  openCriticalFindingsCache.set(state.alerts, findings);
  return findings;
}

/** Open Warning alerts, newest first (ICD-002 §5.14 rule 3, FR-803, ui-direction §3.9). */
export function selectOpenWarnings(state: IncidentState): readonly Alert[] {
  const cached = openWarningsCache.get(state.alerts);
  if (cached) return cached;
  const warnings: Alert[] = [];
  for (const id of state.alertIds) {
    const alert = state.alerts[id];
    if (alert?.level === 'warning' && alert.state === 'open') {
      warnings.push(alert);
    }
  }
  warnings.sort((a, b) => compareByTimeDesc(a.raisedAt, b.raisedAt, a.alertId, b.alertId));
  openWarningsCache.set(state.alerts, warnings);
  return warnings;
}

/**
 * Participation ids currently In distress: those with an `open` `sos` alert (ICD-002 §5.14 rule 5,
 * FR-808 AC 1). Acknowledging an SOS does not clear In distress; only resolving it does.
 */
export function selectInDistressParticipantIds(state: IncidentState): ReadonlySet<string> {
  const cached = inDistressCache.get(state.alerts);
  if (cached) return cached;
  const ids = new Set<string>();
  for (const id of state.alertIds) {
    const alert = state.alerts[id];
    if (alert?.type === 'sos' && alert.state === 'open' && alert.participationId) {
      ids.add(alert.participationId);
    }
  }
  inDistressCache.set(state.alerts, ids);
  return ids;
}

/** Live-received Info alerts (never includes alerts loaded from snapshots, ICD-002 §5.14 rule 4). */
export const selectLiveInfoAlerts = (state: IncidentState): readonly Alert[] =>
  state.liveInfoAlerts;

/**
 * Filters live-received Info alerts to those raised less than 60 s ago by the server clock
 * (ICD-002 §5.14 rule 4, FR-804).
 */
export function filterRecentLiveInfoAlerts(
  liveInfoAlerts: readonly Alert[],
  serverNowMs: number,
): readonly Alert[] {
  return liveInfoAlerts.filter((alert) => {
    const raisedAtMs = Date.parse(alert.raisedAt);
    if (Number.isNaN(raisedAtMs)) return false;
    return serverNowMs - raisedAtMs < INFO_TOAST_MAX_AGE_MS;
  });
}

/** Convenience selector combining `selectLiveInfoAlerts` and `filterRecentLiveInfoAlerts`. */
export const selectInfoToastAlerts =
  (serverNowMs: number) =>
  (state: IncidentState): readonly Alert[] =>
    filterRecentLiveInfoAlerts(state.liveInfoAlerts, serverNowMs);

/** Broadcasts of the incident, newest first by `createdAt` (ICD-002 §5.15). */
export function selectBroadcastList(state: IncidentState): readonly Broadcast[] {
  const cached = broadcastListCache.get(state.broadcasts);
  if (cached) return cached;
  const list: Broadcast[] = [];
  for (const id of state.broadcastIds) {
    const broadcast = state.broadcasts[id];
    if (broadcast) list.push(broadcast);
  }
  list.sort((a, b) => compareByTimeDesc(a.createdAt, b.createdAt, a.broadcastId, b.broadcastId));
  broadcastListCache.set(state.broadcasts, list);
  return list;
}

/** Monotonic counter incremented on every `alerts.summary-changed.v1` hint (ICD-002 §5.16). */
export const selectAlertsSummaryHintCount = (state: IncidentState): number =>
  state.alertsSummaryHintCount;
