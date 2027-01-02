import type {
  DownlinkAck,
  LocationBatch,
  PriorityEvent,
  PriorityEventResult,
  RejectedReport,
} from '@sar/contracts';
import type { ParticipationState } from '../codes';
import type { FieldFixture, FixtureAction, FixtureEvent } from '../fixture/field-fixture';
import { distanceM } from '../geo';
import { newUuid } from '../ids';
import { type Clock, type TimerHandle, toIso } from '../platform/clock';
import type { BooleanSignal } from '../platform/signals';
import { createStore, readOnly, type ReadableStore } from '../store';
import {
  type AnyDownlinkMessage,
  type ChangeStateRequest,
  type FieldBatchResult,
  type FieldDownlink,
  type FieldGateway,
  type FieldIncident,
  type FieldParticipationView,
  type FieldSubject,
  type InvitableList,
  type InvitableParticipant,
  type JoinDecision,
  type JoinRequestItem,
  type OutcomeReport,
  type RosterMember,
  type TaskDistribution,
  type AssignmentResponse,
  GatewayError,
  type JoinRequest,
  type LonLat,
  NetworkError,
  type OwnCoverageArea,
  type Participation,
} from './field-gateway';

/*
 * LoopbackFieldGateway (ADR-0026 rule 5): a local server that answers per ICD-001 §2.3 to §4.3 and ICD-004 v0.7
 * §1.21, driven by the field fixture. It keeps everything in memory and is the gateway of milestone M1, of the tests,
 * and of desk demos. It imitates the server rules that the client depends on; it does not imitate coverage or C2.
 */

const TERMINAL: readonly ParticipationState[] = ['checked-out', 'removed', 'rejected'];
const CRITICAL = new Set(['sos', 'subject-found', 'critical-finding']);
const MAX_REPORTS = 500;

interface CriticalEventRecord {
  readonly eventId: string;
  readonly type: string;
  resolved: boolean;
}

interface LoopParticipation {
  participation: Participation;
  team: FieldParticipationView['team'];
  invitations?: NonNullable<FieldParticipationView['invitations']>;
  assignment: FieldParticipationView['assignment'];
  fieldDataAvailable: boolean;
  safety: boolean;
  /** Periods in which collection was allowed (Scanning or safety tracking), FR-515. */
  windows: { start: number; end: number | null }[];
  endedAt: number | null;
  queue: AnyDownlinkMessage[];
  ackedSeq: number;
  userAcknowledged: Set<string>;
  configSentVersion: number | null;
  criticalEvents: CriticalEventRecord[];
  pendingCheckOutEventId: string | null;
  scanStarted: boolean;
  acceptedReports: number;
  /** The centres of the swept squares of the made-up own coverage (FR-613). */
  swept: LonLat[];
}

const LOOPBACK_SWEEP_M = 20;
const M_PER_DEG = 111_320;

/** Adds a square where the searcher moved a whole side away from the last one; safety tracking is not coverage. */
function sweep(p: LoopParticipation, position: LonLat): void {
  if (p.safety) return;
  const last = p.swept.at(-1);
  if (!last || distanceM(last, position) >= LOOPBACK_SWEEP_M) p.swept.push(position);
}

/** A closed square ring of `sideM` metres around `centre`. */
function square([lon, lat]: LonLat, sideM: number): LonLat[] {
  const dLat = sideM / 2 / M_PER_DEG;
  const dLon = dLat / Math.cos((lat * Math.PI) / 180);
  return [
    [lon - dLon, lat - dLat],
    [lon + dLon, lat - dLat],
    [lon + dLon, lat + dLat],
    [lon - dLon, lat + dLat],
    [lon - dLon, lat - dLat],
  ];
}

/** What the developer panel shows about the loopback server. */
export interface LoopbackState {
  readonly networkAvailable: boolean;
  /** How often each fixture event ran. */
  readonly fired: Readonly<Record<string, number>>;
  /** The participation the manual events act on, or null. */
  readonly activeParticipationId: string | null;
  readonly acceptedReports: number;
  readonly queuedMessages: number;
}

export interface LoopbackOptions {
  fixture: FieldFixture;
  clock: Clock;
  newId?: () => string;
  /** The browser's network state (`navigator.onLine`): offline makes every call fail like a real request. */
  online?: BooleanSignal;
}

const clone = <T>(value: T): T => structuredClone(value);

export class LoopbackFieldGateway implements FieldGateway {
  private readonly fixture: FieldFixture;
  private readonly clock: Clock;
  private readonly newId: () => string;
  private readonly online: BooleanSignal | undefined;
  private readonly incidents: Map<string, FieldFixture['incidents'][number]>;
  private readonly participations = new Map<string, LoopParticipation>();
  private readonly joinRequests = new Map<string, Participation>();
  private pendingJoins: JoinRequestItem[] = [];
  private invitable: InvitableParticipant[] = [];
  private teamVersion = 1;
  private roster: readonly RosterMember[] = [];
  private readonly invitingLeaders = new Map<string, { name: string; phone?: string }>();
  private subjects: FieldSubject[] = [];
  private readonly removedFrom = new Set<string>();
  private readonly batches = new Map<
    string,
    { participationId: string; result: Omit<FieldBatchResult, 'downlink'> }
  >();
  private readonly seenReports = new Set<string>();
  private readonly events = new Map<
    string,
    { participationId: string; result: PriorityEventResult }
  >();
  private readonly timers = new Set<TimerHandle>();
  private readonly enqueued = new Set<
    (participationId: string, message: AnyDownlinkMessage) => void
  >();
  private readonly fired: Record<string, number> = {};
  private networkAvailable = true;
  private joinAnswer: FieldFixture['joinAnswer'];
  private readonly store = createStore<LoopbackState>(this.computeState());
  /** The developer panel's view of the server. */
  readonly state: ReadableStore<LoopbackState> = readOnly(this.store);

  constructor(options: LoopbackOptions) {
    this.fixture = options.fixture;
    this.clock = options.clock;
    this.newId = options.newId ?? newUuid;
    this.online = options.online;
    this.joinAnswer = options.fixture.joinAnswer;
    this.incidents = new Map(
      options.fixture.incidents.map((entry) => [entry.incident.incidentId, clone(entry)]),
    );
  }

  // ---- developer controls -------------------------------------------------------------------------------------

  /** Network loss switch: while false every call throws `NetworkError` (demo step 8). */
  setNetworkAvailable(available: boolean): void {
    this.networkAvailable = available;
    this.changed();
  }

  /** The state the next join request gets (default: the fixture's `joinAnswer`). */
  setJoinAnswer(answer: FieldFixture['joinAnswer']): void {
    this.joinAnswer = answer;
  }

  /** The fixture events, for the developer panel. */
  get fixtureEvents(): readonly FixtureEvent[] {
    return this.fixture.events;
  }

  /** Runs a fixture event now on the active participation. Returns false when there is none. */
  trigger(eventId: string): boolean {
    const event = this.fixture.events.find((e) => e.id === eventId);
    const p = this.activeParticipation();
    if (!event || !p) return false;
    this.run(event, p, {});
    return true;
  }

  /**
   * Every message as it enters a participation's downlink queue: the source of a field hub push (ICD-001 §4.4) for a
   * server that fronts this model (the HTTP gateway tests). Returns the unsubscribe function.
   */
  onEnqueued(listener: (participationId: string, message: AnyDownlinkMessage) => void): () => void {
    this.enqueued.add(listener);
    return () => this.enqueued.delete(listener);
  }

  dispose(): void {
    for (const timer of this.timers) this.clock.clearTimeout(timer);
    this.timers.clear();
    this.enqueued.clear();
  }

  // ---- ICD-001 ------------------------------------------------------------------------------------------------

  async uploadBatch(batch: LocationBatch): Promise<FieldBatchResult> {
    await this.request();
    if (!Array.isArray(batch.reports) || batch.reports.length === 0 || !batch.batchId)
      throw new GatewayError(400, 'batch.schema-invalid');
    if (batch.reports.length > MAX_REPORTS) throw new GatewayError(413, 'batch.too-large');
    const p = this.participation(batch.participationId);

    const stored = this.batches.get(batch.batchId);
    if (stored) {
      // A repeated batchId returns the original result; another participation's result is never returned (§2.6).
      if (stored.participationId !== batch.participationId)
        throw new GatewayError(409, 'batch.id-conflict');
      return { ...clone(stored.result), downlink: this.downlinkFor(p) };
    }

    const now = this.clock.now();
    const rejected: RejectedReport[] = [];
    let acceptedCount = 0;
    let duplicateCount = 0;
    for (const report of batch.reports) {
      const reason = this.screen(report, p, now);
      if (reason) {
        rejected.push({ seq: report.seq, reasonCode: reason });
        continue;
      }
      const key = `${batch.sourceId}\u0000${report.seq}`;
      if (this.seenReports.has(key)) duplicateCount += 1;
      else {
        this.seenReports.add(key);
        acceptedCount += 1;
        sweep(p, [report.lon, report.lat]);
      }
    }
    p.acceptedReports += acceptedCount;
    const result = {
      batchId: batch.batchId,
      acceptedCount,
      duplicateCount,
      rejected,
      serverTime: toIso(now),
    };
    this.batches.set(batch.batchId, { participationId: batch.participationId, result });
    this.changed();
    return { ...clone(result), downlink: this.downlinkFor(p) };
  }

  async sendPriorityEvent(event: PriorityEvent): Promise<PriorityEventResult> {
    await this.request();
    if (!event.eventId || !event.participationId || typeof event.type !== 'string')
      throw new GatewayError(400, 'event.schema-invalid');
    const stored = this.events.get(event.eventId);
    if (stored) {
      // A repeated eventId returns the original response (ICD-001 §3.3).
      if (stored.participationId !== event.participationId)
        throw new GatewayError(409, 'event.id-conflict');
      return clone(stored.result);
    }
    const p = this.participation(event.participationId);
    const result: PriorityEventResult = {
      eventId: event.eventId,
      receivedAt: toIso(this.clock.now()),
      status: 'received',
    };
    this.events.set(event.eventId, { participationId: event.participationId, result });

    if (CRITICAL.has(event.type))
      p.criticalEvents.push({ eventId: event.eventId, type: event.type, resolved: false });
    const context: Record<string, string> = { eventId: event.eventId };
    if (event.type === 'false-alarm-cancel')
      context['cancelsEventId'] = event.payload.cancelsEventId;
    if (event.type === 'check-out') {
      p.pendingCheckOutEventId = event.eventId;
      // ICD-004 §1.21 rule 6: the confirmation always follows; the fixture only chooses the delay.
      const scripted = this.fixture.events.some(
        (e) =>
          e.action.kind === 'confirm-check-out' &&
          e.trigger.on === 'priority-event' &&
          e.trigger.eventType === 'check-out',
      );
      if (!scripted) this.apply({ kind: 'confirm-check-out' }, p, context);
    }
    this.fire({ on: 'priority-event', eventType: event.type }, p, context);
    this.changed();
    return clone(result);
  }

  async pullDownlink(participationId: string, afterSeq?: number): Promise<FieldDownlink> {
    await this.request();
    return this.downlinkFor(this.participation(participationId), afterSeq);
  }

  async ackDownlink(ack: DownlinkAck): Promise<void> {
    await this.request();
    const p = this.participation(ack.participationId);
    const last = p.queue.at(-1)?.recipientSeq ?? 0;
    if (!Number.isInteger(ack.throughSeq) || ack.throughSeq < 0 || ack.throughSeq > last)
      throw new GatewayError(400, 'downlink.ack-invalid');
    p.ackedSeq = Math.max(p.ackedSeq, ack.throughSeq);
    for (const id of ack.userAcknowledgedMessageIds ?? []) p.userAcknowledged.add(id);
    this.changed();
  }

  /** Message ids the user acknowledged (FR-811 AC 2), for tests and the developer panel. */
  userAcknowledged(participationId: string): readonly string[] {
    return [...(this.participations.get(participationId)?.userAcknowledged ?? [])];
  }

  // ---- ICD-004 v0.7 §1.21 (provisional: OQ-065) ---------------------------------------------------------------

  async listIncidents(): Promise<{ items: FieldIncident[] }> {
    await this.request();
    const items = [...this.incidents.values()]
      .map((entry): FieldIncident => {
        const mine = [...this.participations.values()].find(
          (p) =>
            p.participation.incidentId === entry.incident.incidentId &&
            !TERMINAL.includes(p.participation.state),
        );
        return {
          ...clone(entry.incident),
          ...(mine
            ? {
                myParticipation: {
                  participationId: mine.participation.participationId,
                  state: mine.participation.state,
                  version: mine.participation.version,
                },
              }
            : {}),
        };
      })
      .sort((a, b) => b.openedAt.localeCompare(a.openedAt));
    return { items };
  }

  async requestJoin(incidentId: string, request: JoinRequest): Promise<Participation> {
    await this.request();
    const key = `${this.fixture.user.userId}\u0000${request.requestId}`;
    const original = this.joinRequests.get(key);
    if (original) return clone(original);
    // Rejections in the order of §1.21 rule 3.
    const incident = this.incidents.get(incidentId);
    if (!incident) throw new GatewayError(404, 'incident.not-found');
    if (!incident.incident.acceptingJoins)
      throw new GatewayError(422, 'incident.not-accepting-joins');
    if ([...this.participations.values()].some((p) => !TERMINAL.includes(p.participation.state)))
      throw new GatewayError(409, 'participation.already-active');
    if (this.removedFrom.has(incidentId))
      throw new GatewayError(403, 'participation.rejoin-not-allowed');

    const user = this.fixture.user;
    const participation: Participation = {
      participationId: this.newId(),
      incidentId,
      displayName: user.displayName,
      state: this.joinAnswer,
      trustLevel: user.trustLevel,
      isSimulated: false,
      qualifications: [...user.qualifications],
      appointments: [],
      version: 1,
    };
    const p: LoopParticipation = {
      participation,
      team: undefined,
      assignment: undefined,
      fieldDataAvailable: true,
      safety: false,
      windows: [],
      endedAt: null,
      queue: [],
      ackedSeq: 0,
      userAcknowledged: new Set(),
      configSentVersion: null,
      criticalEvents: [],
      pendingCheckOutEventId: null,
      scanStarted: false,
      acceptedReports: 0,
      swept: [],
    };
    this.participations.set(participation.participationId, p);
    this.joinRequests.set(key, clone(participation));
    this.fire({ on: 'join' }, p, {});
    this.changed();
    return clone(participation);
  }

  async getParticipation(participationId: string): Promise<FieldParticipationView> {
    await this.request();
    return this.viewOf(this.participation(participationId));
  }

  /** The loopback has no coverage engine: a square of one sweep width per stretch walked while scanning. */
  async getOwnCoverage(participationId: string): Promise<{ items: OwnCoverageArea[] }> {
    await this.request();
    const p = this.participation(participationId);
    if (p.endedAt !== null) throw new GatewayError(422, 'participation.terminal');
    if (!p.fieldDataAvailable) throw new GatewayError(422, 'incident.disconnected');
    return {
      items: p.swept.map((centre) => ({
        quality: 'normal',
        geometry: { type: 'Polygon', coordinates: [square(centre, LOOPBACK_SWEEP_M)] },
      })),
    };
  }

  async respondToAssignment(assignmentId: string, request: AssignmentResponse): Promise<void> {
    await this.request();
    const p = [...this.participations.values()].find(
      (item) => item.assignment?.assignmentId === assignmentId,
    );
    const assignment = p?.assignment;
    if (!p || !assignment) throw new GatewayError(404, 'assignment.not-found');
    const version = assignment.taskVersion ?? 1;
    if (request.expectedVersion !== version)
      throw new GatewayError(409, 'concurrency.version-conflict', { currentVersion: version });
    if (assignment.state !== 'offered') throw new GatewayError(422, 'assignment.not-offered');
    p.assignment = request.accept
      ? { ...assignment, state: 'accepted', taskVersion: version + 1 }
      : undefined;
    this.changed();
  }

  /** Subject data follows the participation: nothing for a pending request (FR-1002). */
  async listSubjects(incidentId: string): Promise<{ items: FieldSubject[] }> {
    await this.request();
    const approved = [...this.participations.values()].some(
      ({ participation }) =>
        participation.incidentId === incidentId &&
        !['pending-approval', 'rejected', 'checked-out', 'removed'].includes(participation.state),
    );
    return { items: approved ? [...this.subjects] : [] };
  }

  async getSubjectPhoto(subjectId: string): Promise<Blob> {
    await this.request();
    const found = this.subjects.find((s) => s.subjectId === subjectId && s.hasPhoto);
    if (!found) throw new GatewayError(404, 'subject.not-found');
    return new Blob([subjectId], { type: 'image/jpeg' });
  }

  /** Who the search is for (developer control and tests). */
  setSubjects(subjects: readonly FieldSubject[]): void {
    this.subjects = [...subjects];
  }

  async reportOutcome(assignmentId: string, report: OutcomeReport): Promise<void> {
    await this.request();
    const mine = [...this.participations.values()].find(
      (item) => item.assignment?.assignmentId === assignmentId,
    );
    const member = this.roster.find((m) => m.assignment?.assignmentId === assignmentId);
    const version = mine?.assignment?.taskVersion ?? member?.assignment?.taskVersion;
    if (!mine && !member) throw new GatewayError(404, 'assignment.not-found');
    if (version !== undefined && report.expectedVersion !== version)
      throw new GatewayError(409, 'concurrency.version-conflict', { currentVersion: version });
    if (mine && mine.assignment?.state !== 'accepted')
      throw new GatewayError(422, 'assignment.not-accepted');
    if (report.outcome !== 'completed' && !report.reason)
      throw new GatewayError(422, 'assignment.outcome-reason-required');
    if (mine) mine.assignment = undefined;
    this.roster = this.roster.map((m) => {
      if (m !== member) return m;
      return { ...m, assignment: undefined };
    });
    this.changed();
  }

  /** Rejects a pending join request of this user (developer control and tests). */
  rejectJoin(): void {
    for (const p of this.participations.values()) {
      if (p.participation.state !== 'pending-approval') continue;
      p.participation = {
        ...p.participation,
        state: 'rejected',
        version: p.participation.version + 1,
      };
    }
    this.changed();
  }

  /** A team invites the active participation (developer control and tests). */
  invite(teamName: string, leader?: { readonly name: string; readonly phone?: string }): void {
    const p = this.activeParticipation();
    if (!p) return;
    const invitationId = this.newId();
    if (leader) this.invitingLeaders.set(invitationId, leader);
    p.invitations = [...(p.invitations ?? []), { invitationId, teamName, teamVersion: 1 }];
    this.enqueue(p, {
      type: 'field-notification',
      requiresAck: false,
      payload: { code: 'team-invitation', refs: { invitationId }, data: {} },
    });
    this.changed();
  }

  async respondToInvitation(
    invitationId: string,
    answer: { readonly accept: boolean; readonly expectedVersion: number },
  ): Promise<void> {
    await this.request();
    const p = [...this.participations.values()].find((item) =>
      item.invitations?.some((i) => i.invitationId === invitationId),
    );
    const invitation = p?.invitations?.find((i) => i.invitationId === invitationId);
    if (!p || !invitation) throw new GatewayError(404, 'team-invitation.not-found');
    if (answer.expectedVersion !== invitation.teamVersion)
      throw new GatewayError(409, 'concurrency.version-conflict', {
        currentVersion: invitation.teamVersion,
      });
    p.invitations = p.invitations!.filter((i) => i !== invitation);
    if (answer.accept) {
      const leader = this.invitingLeaders.get(invitationId);
      p.team = {
        teamId: this.newId(),
        name: invitation.teamName,
        isLeader: false,
        ...(leader ? { leaderName: leader.name } : {}),
        ...(leader?.phone ? { leaderPhone: leader.phone } : {}),
      };
      if (p.participation.state === 'awaiting-team')
        p.participation = {
          ...p.participation,
          state: 'joined',
          version: p.participation.version + 1,
        };
    }
    this.changed();
  }

  /** A Casual user asks to join (developer control and tests). */
  addJoinRequest(displayName: string): void {
    this.pendingJoins.push({
      participationId: this.newId(),
      displayName,
      requestedAt: toIso(this.clock.now()),
      version: 1,
    });
    this.changed();
  }

  /** The members that the roster returns (developer control and tests). */
  setRoster(members: readonly RosterMember[]): void {
    this.roster = members;
    this.changed();
  }

  async getRoster(participationId: string): Promise<{ items: RosterMember[] }> {
    await this.request();
    this.ledTeam(participationId);
    return { items: [...clone(this.roster)] };
  }

  async distributeTask(participationId: string, request: TaskDistribution): Promise<void> {
    await this.request();
    this.ledTeam(participationId);
    const assignment = this.participation(participationId).assignment;
    if (assignment?.assignmentId !== request.assignmentId || assignment.state !== 'accepted')
      throw new GatewayError(422, 'assignment.not-accepted');
    this.roster = this.roster.map((member) => {
      if (member.participationId !== request.participationId) return member;
      const without = { ...member };
      delete (without as { taskId?: string }).taskId;
      return request.onTask ? { ...without, taskId: assignment.taskId } : without;
    });
    this.changed();
  }

  async listInvitable(participationId: string): Promise<InvitableList> {
    await this.request();
    this.ledTeam(participationId);
    return { items: clone(this.invitable), teamVersion: this.teamVersion };
  }

  async inviteToTeam(
    participationId: string,
    invitation: { readonly participationId: string; readonly expectedVersion: number },
  ): Promise<void> {
    await this.request();
    this.ledTeam(participationId);
    if (!this.invitable.some((p) => p.participationId === invitation.participationId))
      throw new GatewayError(409, 'team.invitation-pending');
    if (invitation.expectedVersion !== this.teamVersion)
      throw new GatewayError(409, 'concurrency.version-conflict', {
        currentVersion: this.teamVersion,
      });
    this.invitable = this.invitable.filter((p) => p.participationId !== invitation.participationId);
    this.teamVersion += 1;
    this.changed();
  }

  /** Who the leader may invite (developer control and tests). */
  setInvitable(participants: readonly InvitableParticipant[]): void {
    this.invitable = [...participants];
  }

  async listJoinRequests(participationId: string): Promise<{ items: JoinRequestItem[] }> {
    await this.request();
    this.ledTeam(participationId);
    return { items: clone(this.pendingJoins) };
  }

  async decideJoinRequest(
    participationId: string,
    requestParticipationId: string,
    decision: JoinDecision,
  ): Promise<void> {
    await this.request();
    this.ledTeam(participationId);
    const pending = this.pendingJoins.find((r) => r.participationId === requestParticipationId);
    if (!pending) throw new GatewayError(422, 'participation.not-pending');
    if (decision.expectedVersion !== pending.version)
      throw new GatewayError(409, 'concurrency.version-conflict', {
        currentVersion: pending.version,
      });
    this.pendingJoins = this.pendingJoins.filter((r) => r !== pending);
    this.changed();
  }

  private ledTeam(participationId: string): void {
    if (this.participation(participationId).team?.isLeader !== true)
      throw new GatewayError(404, 'participation.not-found');
  }

  async changeState(participationId: string, request: ChangeStateRequest): Promise<Participation> {
    await this.request();
    const p = this.participation(participationId);
    const current = p.participation;
    if (request.expectedVersion !== current.version)
      throw new GatewayError(409, 'concurrency.version-conflict', {
        currentVersion: current.version,
      });
    const allowed: Record<string, readonly string[]> = {
      joined: ['scanning'],
      scanning: ['joined', 'paused'],
      paused: ['scanning'],
    };
    if (!allowed[current.state]?.includes(request.targetState))
      throw new GatewayError(422, 'participation.transition-not-allowed');
    if (request.targetState === 'scanning' && current.trustLevel === 'casual' && !p.team)
      throw new GatewayError(422, 'participation.team-required');

    const now = this.clock.now();
    if (request.targetState === 'scanning' && !p.safety) p.windows.push({ start: now, end: null });
    if (request.targetState !== 'scanning' && !p.safety) closeWindow(p, now);
    p.participation = { ...current, state: request.targetState, version: current.version + 1 };
    if (request.targetState === 'scanning' && !p.scanStarted) {
      p.scanStarted = true;
      this.fire({ on: 'scan-start' }, p, {});
    }
    this.changed();
    return clone(p.participation);
  }

  // ---- internals ----------------------------------------------------------------------------------------------

  /** Every call is asynchronous and fails while the network is off. */
  private async request(): Promise<void> {
    await Promise.resolve();
    if (!this.networkAvailable || (this.online && !this.online.get())) throw new NetworkError();
  }

  private participation(participationId: string): LoopParticipation {
    const p = this.participations.get(participationId);
    if (!p) throw new GatewayError(404, 'participation.not-found');
    return p;
  }

  private activeParticipation(): LoopParticipation | undefined {
    const all = [...this.participations.values()];
    return all.findLast((p) => !TERMINAL.includes(p.participation.state)) ?? all.at(-1);
  }

  /** ICD-001 §2.5, in the order of the telemetry service (`ReportScreening`). */
  private screen(report: LocationBatch['reports'][number], p: LoopParticipation, now: number) {
    const finite = [report.lat, report.lon, report.horizontalAccuracyM].every(Number.isFinite);
    if (!finite || Math.abs(report.lat) > 90 || Math.abs(report.lon) > 180)
      return 'report.invalid-coordinates';
    const t = Date.parse(report.deviceTime);
    if (!Number.isFinite(t) || t > now + this.fixture.clockSkewThresholdSec * 1000)
      return 'report.future-time';
    if (p.endedAt !== null && t > p.endedAt) return 'report.after-participation-end';
    const inWindow = p.windows.some((w) => t >= w.start && (w.end === null || t <= w.end));
    return inWindow ? null : 'report.outside-collection-window';
  }

  private collectionMode(p: LoopParticipation): 'scanning' | 'safety' | 'stop' {
    if (p.endedAt !== null) return 'stop';
    if (p.safety) return 'safety';
    return p.participation.state === 'scanning' ? 'scanning' : 'stop';
  }

  /** ICD-001 §4.1: messages after `afterSeq` (default: the last acknowledged), config only when it changed. */
  private downlinkFor(p: LoopParticipation, afterSeq?: number): FieldDownlink {
    const after = afterSeq ?? p.ackedSeq;
    const { configVersion, ...config } = this.fixture.config;
    const sendConfig = p.configSentVersion !== configVersion;
    p.configSentVersion = configVersion;
    return {
      messages: clone(p.queue.filter((m) => m.recipientSeq > after)),
      collection: { mode: this.collectionMode(p) },
      configVersion,
      ...(sendConfig ? { config: { ...config } } : {}),
    };
  }

  private viewOf(p: LoopParticipation): FieldParticipationView {
    const entry = this.incidents.get(p.participation.incidentId)!;
    const incident = entry.incident;
    // Without field data: no area, team, or task; the name stays, as the generated `FieldIncidentContext` requires it
    // (OQ-127). The core shows only `incidentId` and `mode` then (FR-1008 AC 3).
    if (!p.fieldDataAvailable)
      return {
        participation: clone(p.participation),
        incident: { incidentId: incident.incidentId, mode: incident.mode, name: incident.name },
        fieldDataAvailable: false,
      };
    return clone({
      participation: p.participation,
      incident: {
        incidentId: incident.incidentId,
        mode: incident.mode,
        name: incident.name,
        ...(entry.subStatus ? { subStatus: entry.subStatus } : {}),
        searchArea: entry.searchArea,
        ...(entry.searchAreaShape ? { searchAreaShape: entry.searchAreaShape } : {}),
      },
      ...(p.team ? { team: p.team } : {}),
      ...(p.invitations?.length ? { invitations: p.invitations } : {}),
      ...(p.assignment ? { assignment: p.assignment } : {}),
      fieldDataAvailable: true,
    });
  }

  private enqueue(
    p: LoopParticipation,
    message: { type: string; requiresAck: boolean; payload?: Readonly<Record<string, unknown>> },
  ): void {
    const recipientSeq = (p.queue.at(-1)?.recipientSeq ?? 0) + 1;
    const queued = {
      recipientSeq,
      messageId: this.newId(),
      createdAt: toIso(this.clock.now()),
      requiresAck: message.requiresAck,
      type: message.type,
      ...(message.payload ? { payload: clone(message.payload) } : {}),
    } as AnyDownlinkMessage;
    p.queue.push(queued);
    for (const listener of [...this.enqueued])
      listener(p.participation.participationId, clone(queued));
  }

  private fire(
    cause: { on: 'join' | 'scan-start' } | { on: 'priority-event'; eventType: string },
    p: LoopParticipation,
    context: Record<string, string>,
  ): void {
    for (const event of this.fixture.events) {
      const t = event.trigger;
      if (t.on !== cause.on) continue;
      if (
        t.on === 'priority-event' &&
        cause.on === 'priority-event' &&
        t.eventType !== cause.eventType
      )
        continue;
      const timer = this.clock.setTimeout(() => {
        this.timers.delete(timer);
        this.run(event, p, context);
      }, t.delayMs);
      this.timers.add(timer);
    }
  }

  private run(event: FixtureEvent, p: LoopParticipation, context: Record<string, string>): void {
    this.fired[event.id] = (this.fired[event.id] ?? 0) + 1;
    this.apply(event.action, p, context);
    this.changed();
  }

  private apply(
    action: FixtureAction,
    p: LoopParticipation,
    context: Record<string, string>,
  ): void {
    const now = this.clock.now();
    const bump = (change: Partial<Participation>) => {
      p.participation = { ...p.participation, ...change, version: p.participation.version + 1 };
    };
    switch (action.kind) {
      case 'downlink':
        this.enqueue(p, action.message);
        break;
      case 'assign':
        if (!p.fieldDataAvailable || p.endedAt !== null) break;
        p.team = clone(action.team);
        p.assignment = clone(action.assignment);
        bump({ teamId: action.team.teamId, taskId: action.assignment.taskId });
        this.enqueue(p, {
          type: 'field-notification',
          requiresAck: false,
          payload: {
            code: action.notificationCode,
            refs: {
              teamId: action.team.teamId,
              taskId: action.assignment.taskId,
              assignmentId: action.assignment.assignmentId,
            },
            data: {},
          },
        });
        break;
      case 'approve':
        if (['pending-approval', 'awaiting-team'].includes(p.participation.state))
          bump({ state: 'joined' });
        break;
      case 'resolve-open-event': {
        const open = p.criticalEvents.findLast((e) => !e.resolved);
        if (open) this.resolve(p, open, action.cause);
        break;
      }
      case 'resolve-cancelled-event': {
        const target = p.criticalEvents.find((e) => e.eventId === context['cancelsEventId']);
        if (target && !target.resolved) this.resolve(p, target, action.cause);
        break;
      }
      case 'confirm-check-out': {
        const eventId = p.pendingCheckOutEventId;
        if (!eventId) break;
        p.pendingCheckOutEventId = null;
        if (!TERMINAL.includes(p.participation.state))
          bump({ state: 'checked-out', endReason: 'checked-out' });
        if (p.endedAt === null) p.endedAt = now;
        closeWindow(p, now);
        this.enqueue(p, { type: 'check-out-confirmed', requiresAck: false, payload: { eventId } });
        break;
      }
      case 'remove-participation':
        if (TERMINAL.includes(p.participation.state)) break;
        bump({ state: 'removed', endReason: 'removed' });
        p.endedAt = now;
        p.fieldDataAvailable = false;
        p.safety = false;
        closeWindow(p, now);
        this.removedFrom.add(p.participation.incidentId);
        this.enqueue(p, { type: 'participation-removed', requiresAck: false, payload: {} });
        break;
      case 'disconnect-incident': {
        const incidentId = p.participation.incidentId;
        const entry = this.incidents.get(incidentId);
        if (entry)
          this.incidents.set(incidentId, {
            ...entry,
            incident: { ...entry.incident, acceptingJoins: false },
          });
        for (const other of this.participations.values()) {
          if (other.participation.incidentId !== incidentId || other.endedAt !== null) continue;
          other.fieldDataAvailable = false;
          if (!other.safety) {
            other.safety = true;
            closeWindow(other, now);
            other.windows.push({ start: now, end: null });
          }
          this.enqueue(other, { type: 'incident-disconnect', requiresAck: false, payload: {} });
        }
        break;
      }
    }
  }

  private resolve(p: LoopParticipation, event: CriticalEventRecord, cause: string): void {
    event.resolved = true;
    this.enqueue(p, {
      type: 'priority-event-resolved',
      requiresAck: false,
      payload: { eventId: event.eventId, eventType: event.type, cause },
    });
  }

  private computeState(): LoopbackState {
    const active = this.participations ? this.activeParticipation() : undefined;
    return {
      networkAvailable: this.networkAvailable ?? true,
      fired: { ...(this.fired ?? {}) },
      activeParticipationId: active?.participation.participationId ?? null,
      acceptedReports: active?.acceptedReports ?? 0,
      queuedMessages: active?.queue.length ?? 0,
    };
  }

  private changed(): void {
    this.store.set(this.computeState());
  }
}

function closeWindow(p: LoopParticipation, now: number): void {
  const open = p.windows.at(-1);
  if (open && open.end === null) open.end = now;
}
