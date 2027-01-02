import type {
  BatchResult,
  Downlink,
  DownlinkAck,
  DownlinkMessage,
  DownlinkMessageCommon,
  LocationBatch,
  PriorityEvent,
  PriorityEventResult,
} from '@sar/contracts';
import type { ParticipationState } from '../codes';

/*
 * The one port through which the core reaches the server (ADR-0026 rule 5). The ICD-001 operations use the
 * generated contract types of `packages/contracts`. The user participation operations of ICD-004 v0.7 §1.21 keep
 * their app-local types below (the store shapes rest on them); they match the generated ones of S8-09 field by field,
 * and `HttpFieldGateway` (S8-12, on the generated `packages/api-client`) maps between the two. The OQ-065 marks
 * record where they came from.
 */

/** A WGS 84 position `[lon, lat]`. */
export type LonLat = readonly [lon: number, lat: number];

/** GeoJSON polygon (search area, task geometry), `[lon, lat]` rings. */
export interface GeoPolygon {
  readonly type: 'Polygon';
  readonly coordinates: readonly (readonly LonLat[])[];
}

/** GeoJSON multi-polygon, `[lon, lat]` rings. */
interface GeoMultiPolygon {
  readonly type: 'MultiPolygon';
  readonly coordinates: readonly (readonly (readonly LonLat[])[])[];
}

/** One swept area of the own coverage (ICD-002 §4.3): always an estimate (FR-610). */
export interface OwnCoverageArea {
  /** `normal` or `low-accuracy`; an open catalog. */
  readonly quality: string;
  readonly geometry: GeoPolygon | GeoMultiPolygon;
}

/** `IncidentSummary.searchAreaShape` (FR-207). */
export interface SearchAreaShape {
  readonly type: string;
  readonly radiusM?: number;
}

/** A downlink message of a type this client does not know (OQ-061): kept by `recipientSeq`, shown generically. */
type UnknownDownlinkMessage = DownlinkMessageCommon & {
  readonly type: string;
  readonly payload?: Record<string, unknown>;
};

/** Every message the downlink may carry: the contract variants, or a newer type (additive, ICD-001 §4.2). */
export type AnyDownlinkMessage = DownlinkMessage | UnknownDownlinkMessage;

/** `Downlink` (ICD-001 §4.1) as the client must read it: messages may include unknown types. */
export type FieldDownlink = Omit<Downlink, 'messages'> & { messages: AnyDownlinkMessage[] };

/** `BatchResult` (ICD-001 §2.4) with a `FieldDownlink`. */
export type FieldBatchResult = Omit<BatchResult, 'downlink'> & { downlink: FieldDownlink };

// provisional: OQ-065 (ICD-004 v0.7 §1.21 `FieldIncident`)
export interface FieldIncident {
  readonly incidentId: string;
  readonly name: string;
  /** Incident type code (FR-203). */
  readonly type: string;
  /** `exercise` or `real` (FR-301 AC 3). */
  readonly mode: string;
  /** False while demobilizing or after an incident-wide disconnect (FR-301 AC 2). */
  readonly acceptingJoins: boolean;
  readonly openedAt: string;
  /** The caller's non-terminal participation in this incident (resume after a restart). */
  readonly myParticipation?: {
    readonly participationId: string;
    readonly state: ParticipationState;
    readonly version: number;
  };
}

// provisional: OQ-065 (ICD-004 v0.7 §1.21 `JoinRequest`)
export interface JoinRequest {
  /** Idempotency key: a repeated `requestId` returns the original result. */
  readonly requestId: string;
  readonly dataNoticeAcceptedAt: string;
  readonly batteryPctAtJoin?: number;
}

// provisional: OQ-065 (ICD-004 §1.5 `Participation`)
export interface Participation {
  readonly participationId: string;
  readonly incidentId: string;
  readonly displayName: string;
  readonly state: ParticipationState;
  /** `casual`, `trained`, `tl-qualified`. */
  readonly trustLevel: string;
  readonly isSimulated: boolean;
  readonly qualifications?: readonly string[];
  readonly teamId?: string;
  readonly taskId?: string;
  readonly endReason?: string;
  readonly appointments?: readonly string[];
  readonly version: number;
}

// provisional: OQ-065 (ICD-004 v0.7 §1.21 `FieldParticipationView`)
/** A subject as the server sends it to this caller's tier (ICD-004 §1.10, FR-1001): absent fields are not theirs to see. */
export interface FieldSubject {
  readonly subjectId: string;
  readonly displayLabel: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly age?: number;
  readonly description?: string;
  readonly clothing?: string;
  readonly equipment?: string;
  readonly circumstances?: string;
  readonly hasPhoto: boolean;
  readonly photoVersion?: number;
}

export interface OutcomeReport {
  readonly outcome: string;
  /** Mandatory for a partial or missing completion (FR-408 AC 1). */
  readonly reason?: string;
  readonly expectedVersion: number;
}

interface TeamInvitation {
  readonly invitationId: string;
  readonly teamName: string;
  /** The `expectedVersion` of the answer. */
  readonly teamVersion: number;
}

export interface FieldParticipationView {
  readonly participation: Participation;
  /** With `fieldDataAvailable = false` only `incidentId` and `mode` are present (FR-1008 AC 3). */
  readonly incident: {
    readonly incidentId: string;
    readonly mode: string;
    readonly name?: string;
    readonly subStatus?: string;
    readonly searchArea?: GeoPolygon;
    readonly searchAreaShape?: SearchAreaShape;
  };
  readonly team?: {
    readonly teamId: string;
    readonly name: string;
    readonly isLeader: boolean;
    /** For a member: who leads the team and how to phone them (FR-1004); absent for the leader. */
    readonly leaderName?: string;
    readonly leaderPhone?: string;
  };
  /** Pending team invitations of the participation (FR-310 AC 1). */
  readonly invitations?: readonly TeamInvitation[];
  readonly assignment?: {
    readonly assignmentId: string;
    readonly taskId: string;
    readonly taskName: string;
    readonly geometry: GeoPolygon;
    readonly sweepWidthM: number;
    readonly instructions?: string;
    readonly state: string;
    /** Sent as `expectedVersion` with a response (ICD-004 section 1.22). */
    readonly taskVersion?: number;
    /** `participation` or `team`. */
    readonly assigneeKind?: string;
  };
  /** False after an incident-wide disconnect, removal, or block. */
  readonly fieldDataAvailable: boolean;
}

// provisional: OQ-065 (ICD-004 §1.4 `ChangeParticipationStateRequest`, owned use per §1.21)
export interface ChangeStateRequest {
  readonly targetState: 'joined' | 'scanning' | 'paused';
  readonly expectedVersion: number;
}

export interface AssignmentResponse {
  readonly accept: boolean;
  readonly reason?: string;
  readonly expectedVersion: number;
}

export interface JoinRequestItem {
  readonly participationId: string;
  readonly displayName: string;
  readonly requestedAt: string;
  readonly version: number;
}

/** A participant without a team, as the Team Leader may see them: a name and a state (ICD-004 §1.22). */
export interface InvitableParticipant {
  readonly participationId: string;
  readonly displayName: string;
  readonly state: string;
}

export interface InvitableList {
  readonly items: readonly InvitableParticipant[];
  /** The `expectedVersion` of an invitation. */
  readonly teamVersion: number;
}

export interface JoinDecision {
  readonly approve: boolean;
  readonly expectedVersion: number;
}

export interface RosterMember {
  readonly participationId: string;
  readonly displayName: string;
  /** For the own Team Leader only (FR-1004). */
  readonly phone?: string;
  readonly state: string;
  readonly commStatus: string;
  readonly inDistress: boolean;
  /** Overlay statuses (FR-307 AC 4). */
  readonly batteryCritical?: boolean;
  readonly lowAccuracy?: boolean;
  readonly position?: {
    readonly lat: number;
    readonly lon: number;
    readonly horizontalAccuracyM: number;
  };
  readonly positionTime?: string;
  /** The task the member works on, when any. */
  readonly taskId?: string;
  /** The member's own accepted assignment, whose outcome the leader may report (FR-408). */
  readonly assignment?: {
    readonly assignmentId: string;
    readonly taskName: string;
    readonly taskVersion: number;
  };
}

export interface TaskDistribution {
  readonly assignmentId: string;
  readonly participationId: string;
  readonly onTask: boolean;
  readonly expectedVersion: number;
}

export interface UploadOptions {
  /** True when this `batchId` was sent before: the answer can be the stored result of that upload. */
  readonly repeated?: boolean;
}

export interface FieldGateway {
  /** `POST /v1/telemetry/batches` (ICD-001 §2). */
  uploadBatch(batch: LocationBatch, options?: UploadOptions): Promise<FieldBatchResult>;
  /** `POST /v1/telemetry/priority-events` (ICD-001 §3): resolves on `202`. */
  sendPriorityEvent(event: PriorityEvent): Promise<PriorityEventResult>;
  /** `GET /v1/telemetry/downlink` (ICD-001 §4.3); without `afterSeq` the server uses the last acknowledged sequence. */
  pullDownlink(participationId: string, afterSeq?: number): Promise<FieldDownlink>;
  /** `POST /v1/telemetry/downlink/ack` (ICD-001 §4.3): resolves on `204`. */
  ackDownlink(ack: DownlinkAck): Promise<void>;

  /** provisional: OQ-065. `GET /v1/field/incidents` (ICD-004 v0.7 §1.21). */
  listIncidents(): Promise<{ items: FieldIncident[] }>;
  /** provisional: OQ-065. `POST /v1/incidents/{incidentId}/participations` (§1.21): `201 Participation`. */
  requestJoin(incidentId: string, request: JoinRequest): Promise<Participation>;
  /** provisional: OQ-065. `GET /v1/field/participations/{participationId}` (§1.21). */
  getParticipation(participationId: string): Promise<FieldParticipationView>;
  /** `GET /v1/field/participations/{participationId}/coverage` (ICD-002 §4.3, FR-613). */
  getOwnCoverage(participationId: string): Promise<{ items: OwnCoverageArea[] }>;
  /** provisional: OQ-065. `POST /v1/participations/{participationId}/state` (§1.4 for an owned participation). */
  changeState(participationId: string, request: ChangeStateRequest): Promise<Participation>;
  // FR-404 (ICD-004 §1.22): `POST /v1/assignments/{assignmentId}/response`.
  respondToAssignment(assignmentId: string, request: AssignmentResponse): Promise<void>;
  // FR-209, FR-1001 (ICD-004 §1.10): who the search is for.
  listSubjects(incidentId: string): Promise<{ items: FieldSubject[] }>;
  getSubjectPhoto(subjectId: string): Promise<Blob>;
  // FR-408 (ICD-004 §1.17): `POST /v1/assignments/{assignmentId}/outcome`.
  reportOutcome(assignmentId: string, report: OutcomeReport): Promise<void>;
  // FR-310 (ICD-004 §1.15): `POST /v1/team-invitations/{invitationId}/response`.
  respondToInvitation(
    invitationId: string,
    answer: { readonly accept: boolean; readonly expectedVersion: number },
  ): Promise<void>;
  // FR-305 AC 4, FR-316 AC 2 (ICD-004 §1.22): the Team Leader's join requests.
  listJoinRequests(participationId: string): Promise<{ items: JoinRequestItem[] }>;
  decideJoinRequest(
    participationId: string,
    requestParticipationId: string,
    decision: JoinDecision,
  ): Promise<void>;
  // FR-310 (ICD-004 §1.22): the Team Leader invites a participant without a team.
  listInvitable(participationId: string): Promise<InvitableList>;
  inviteToTeam(
    participationId: string,
    invitation: { readonly participationId: string; readonly expectedVersion: number },
  ): Promise<void>;
  // FR-316, ADR-0028 (ICD-004 §1.22): the members of the led team.
  getRoster(participationId: string): Promise<{ items: RosterMember[] }>;
  // FR-405, ADR-0029: which members work on the team's accepted task.
  distributeTask(participationId: string, request: TaskDistribution): Promise<void>;
  // Cancelling a join request and checking out are the `check-out` priority event (§1.21 rule 5): no own operation.
}

/** A whole-request rejection with an HTTP status and a reason code (ICD-001 §2.6, ICD-004). */
export class GatewayError extends Error {
  constructor(
    readonly status: number,
    readonly reasonCode: string,
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(`${status} ${reasonCode}`);
    this.name = 'GatewayError';
  }
}

/** The server was not reached (offline, DNS, timeout): keep the data and retry (ICD-001 §2.6). */
export class NetworkError extends Error {
  readonly reasonCode = 'network.unavailable';
  constructor(message = 'network unavailable') {
    super(message);
    this.name = 'NetworkError';
  }
}

/** Retry rule of ICD-001 §2.6: network errors, `5xx`, `429`, and `401` (after a token refresh, S8-06) are retried. */
export function isRetryable(error: unknown): boolean {
  if (error instanceof NetworkError) return true;
  if (error instanceof GatewayError)
    return error.status >= 500 || error.status === 429 || error.status === 401;
  return false;
}

/** The services answer `auth.user-blocked`; ICD-001 §2.6 names `user.blocked`. */
export function isBlockedCode(reasonCode: string | null): boolean {
  return reasonCode === 'auth.user-blocked' || reasonCode === 'user.blocked';
}

export function reasonCodeOf(error: unknown): string {
  if (error instanceof GatewayError || error instanceof NetworkError) return error.reasonCode;
  return 'unknown';
}
