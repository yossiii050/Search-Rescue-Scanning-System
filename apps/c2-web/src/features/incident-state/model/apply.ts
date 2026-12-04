import type {
  AnyLiveMessage,
  CoverageSnapshot,
  OperationsSnapshot,
  TelemetrySnapshot,
} from '@sar/contracts';
import type { CoverageState, IncidentData, Participant } from './types';

type Participants = Readonly<Record<string, Participant>>;

/** The telemetry-owned fields of a participant. */
const TELEMETRY_FIELDS = ['commStatus', 'lastDataReceivedAt', 'sourceFlags', 'position'] as const;

function withParticipants(data: IncidentData, participants: Participants): IncidentData {
  const ids = Object.keys(participants);
  const sameIds =
    ids.length === data.participantIds.length && ids.every((id) => id in data.participants);
  return { ...data, participants, participantIds: sameIds ? data.participantIds : ids };
}

function isEmpty(participant: Participant): boolean {
  return Object.keys(participant).length === 1; // only participationId
}

/** Change one participant; an unchanged one keeps its identity. */
function updateParticipant(
  data: IncidentData,
  participationId: string,
  change: (current: Participant) => Participant,
): IncidentData {
  const current = data.participants[participationId] ?? { participationId };
  const next = change(current);
  if (next === current) return data;
  return withParticipants(data, { ...data.participants, [participationId]: next });
}

function without<T extends object>(value: T, keys: readonly (keyof T)[]): T {
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy;
}

/** Replace what the telemetry snapshot owns; participants absent from it lose their telemetry fields. */
export function applyTelemetrySnapshot(
  data: IncidentData,
  snapshot: TelemetrySnapshot,
): IncidentData {
  const items = new Map(snapshot.participants.map((item) => [item.participationId, item]));
  const next: Record<string, Participant> = {};
  for (const [id, participant] of Object.entries(data.participants)) {
    if (!items.has(id)) {
      const rest = without(participant, TELEMETRY_FIELDS);
      if (!isEmpty(rest)) next[id] = rest;
    }
  }
  for (const item of snapshot.participants) {
    const base = without(
      data.participants[item.participationId] ?? { participationId: item.participationId },
      TELEMETRY_FIELDS,
    );
    next[item.participationId] = {
      ...base,
      commStatus: item.commStatus,
      ...(item.lastDataReceivedAt === undefined
        ? {}
        : { lastDataReceivedAt: item.lastDataReceivedAt }),
      ...(item.sourceFlags === undefined ? {} : { sourceFlags: item.sourceFlags }),
      ...(item.position === undefined ? {} : { position: item.position }),
    };
  }
  return withParticipants(data, next);
}

/** Replace what the operations snapshot owns: incident, participants, reference points, subjects, teams, and tasks. */
export function applyOperationsSnapshot(
  data: IncidentData,
  snapshot: OperationsSnapshot,
): IncidentData {
  const summaries = new Map(
    snapshot.participants.map((summary) => [summary.participationId, summary]),
  );
  const next: Record<string, Participant> = {};
  for (const [id, participant] of Object.entries(data.participants)) {
    if (!summaries.has(id)) {
      const rest = without(participant, ['summary']);
      if (!isEmpty(rest)) next[id] = rest;
    }
  }
  for (const summary of snapshot.participants) {
    next[summary.participationId] = {
      ...(data.participants[summary.participationId] ?? {
        participationId: summary.participationId,
      }),
      summary,
    };
  }
  const referencePoints = Object.fromEntries(
    (snapshot.referencePoints ?? []).map((rp) => [rp.referencePointId, rp]),
  );
  const referencePointIds = (snapshot.referencePoints ?? []).map((rp) => rp.referencePointId);
  const subjects = Object.fromEntries((snapshot.subjects ?? []).map((s) => [s.subjectId, s]));
  const subjectIds = (snapshot.subjects ?? []).map((s) => s.subjectId);
  const teams = Object.fromEntries((snapshot.teams ?? []).map((team) => [team.teamId, team]));
  const teamIds = (snapshot.teams ?? []).map((team) => team.teamId);
  const tasks = Object.fromEntries((snapshot.tasks ?? []).map((task) => [task.taskId, task]));
  const taskIds = (snapshot.tasks ?? []).map((task) => task.taskId);
  const alerts = Object.fromEntries((snapshot.alerts ?? []).map((alert) => [alert.alertId, alert]));
  const alertIds = (snapshot.alerts ?? []).map((alert) => alert.alertId);
  const broadcasts = Object.fromEntries(
    (snapshot.broadcasts ?? []).map((broadcast) => [broadcast.broadcastId, broadcast]),
  );
  const broadcastIds = (snapshot.broadcasts ?? []).map((broadcast) => broadcast.broadcastId);
  return {
    ...withParticipants(data, next),
    incident: snapshot.incident,
    referencePoints,
    referencePointIds,
    subjects,
    subjectIds,
    teams,
    teamIds,
    tasks,
    taskIds,
    alerts,
    alertIds,
    broadcasts,
    broadcastIds,
    liveLogEntries: [],
    operationsSnapshotCount: data.operationsSnapshotCount + 1,
  };
}

export function applyCoverageSnapshot(
  data: IncidentData,
  snapshot: CoverageSnapshot,
): IncidentData {
  const coverage: CoverageState = {
    items: Object.fromEntries(snapshot.items.map((item) => [item.itemId, item])),
    stats: snapshot.stats,
    ...(snapshot.gaps === undefined ? {} : { gaps: snapshot.gaps }),
  };
  return { ...data, coverage };
}

/**
 * Apply one sequenced live message. Sequencing (order, duplicates, gaps) is decided by the caller;
 * this only changes the data. A type this client does not know changes nothing (ICD-002 section 6:
 * real clients ignore unknown types), and the message is not an error.
 */
export function applyMessage(data: IncidentData, message: AnyLiveMessage): IncidentData {
  switch (message.type) {
    case 'participant.positions.v1':
      return message.data.items.reduce(
        (acc, position) =>
          updateParticipant(acc, position.participationId, (p) => ({ ...p, position })),
        data,
      );
    case 'participant.comm-status.v1': {
      const { participationId, commStatus, lastDataReceivedAt, sourceFlags } = message.data;
      return updateParticipant(data, participationId, (p) => ({
        ...without(p, ['sourceFlags']),
        commStatus,
        lastDataReceivedAt,
        ...(sourceFlags === undefined ? {} : { sourceFlags }),
      }));
    }
    case 'participant.upserted.v1':
      return updateParticipant(data, message.data.participationId, (p) => {
        if (p.summary && message.data.version < p.summary.version) return p;
        return { ...p, summary: message.data };
      });
    case 'incident.updated.v1':
      if (data.incident && message.data.version < data.incident.version) return data;
      return { ...data, incident: message.data };
    case 'reference-point.upserted.v1': {
      const rp = message.data;
      const current = data.referencePoints[rp.referencePointId];
      if (current && rp.version < current.version) return data;
      const referencePoints = { ...data.referencePoints, [rp.referencePointId]: rp };
      const referencePointIds =
        rp.referencePointId in data.referencePoints
          ? data.referencePointIds
          : [...data.referencePointIds, rp.referencePointId];
      return { ...data, referencePoints, referencePointIds };
    }
    case 'subject.updated.v1': {
      const subject = message.data;
      const current = data.subjects[subject.subjectId];
      if (current && subject.version < current.version) return data;
      const subjects = { ...data.subjects, [subject.subjectId]: subject };
      const subjectIds =
        subject.subjectId in data.subjects
          ? data.subjectIds
          : [...data.subjectIds, subject.subjectId];
      return { ...data, subjects, subjectIds };
    }
    case 'team.upserted.v1': {
      const team = message.data;
      const current = data.teams[team.teamId];
      if (current && team.version < current.version) return data;
      const teams = { ...data.teams, [team.teamId]: team };
      const teamIds = team.teamId in data.teams ? data.teamIds : [...data.teamIds, team.teamId];
      return { ...data, teams, teamIds };
    }
    case 'task.upserted.v1': {
      const task = message.data;
      const current = data.tasks[task.taskId];
      if (current && task.version < current.version) return data;
      const tasks = { ...data.tasks, [task.taskId]: task };
      const taskIds = task.taskId in data.tasks ? data.taskIds : [...data.taskIds, task.taskId];
      return { ...data, tasks, taskIds };
    }
    case 'alert.upserted.v1': {
      const alert = message.data;
      const current = data.alerts[alert.alertId];
      if (current && alert.version < current.version) return data;
      const alerts = { ...data.alerts, [alert.alertId]: alert };
      const alertIds =
        alert.alertId in data.alerts ? data.alertIds : [...data.alertIds, alert.alertId];
      const liveInfoAlerts =
        alert.level === 'info' &&
        !data.liveInfoAlerts.some((existing) => existing.alertId === alert.alertId)
          ? [...data.liveInfoAlerts, alert]
          : data.liveInfoAlerts;
      return { ...data, alerts, alertIds, liveInfoAlerts };
    }
    case 'broadcast.upserted.v1': {
      const broadcast = message.data;
      const current = data.broadcasts[broadcast.broadcastId];
      if (current && broadcast.version < current.version) return data;
      const broadcasts = { ...data.broadcasts, [broadcast.broadcastId]: broadcast };
      const broadcastIds =
        broadcast.broadcastId in data.broadcasts
          ? data.broadcastIds
          : [...data.broadcastIds, broadcast.broadcastId];
      return { ...data, broadcasts, broadcastIds };
    }
    case 'log.entry-added.v1': {
      const entry = message.data;
      if (data.liveLogEntries.some((existing) => existing.entryId === entry.entryId)) {
        return data;
      }
      return { ...data, liveLogEntries: [entry, ...data.liveLogEntries] };
    }
    case 'coverage.updated.v1': {
      const items = { ...data.coverage?.items };
      for (const id of message.data.removedItemIds) delete items[id];
      for (const item of message.data.upserted) items[item.itemId] = item;
      const coverage: CoverageState = {
        items,
        stats: message.data.stats,
        ...(data.coverage?.gaps === undefined ? {} : { gaps: data.coverage.gaps }),
      };
      return { ...data, coverage };
    }
    case 'coverage.gaps.v1': {
      if (!data.coverage) return data;
      return {
        ...data,
        coverage: {
          ...data.coverage,
          gaps: message.data,
        },
      };
    }
    default:
      // `stream.resync-required.v1` is handled by the sequencing logic; anything else is unknown.
      return data;
  }
}
