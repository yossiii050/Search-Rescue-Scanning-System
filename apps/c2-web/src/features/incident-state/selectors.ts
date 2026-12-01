import type {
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
