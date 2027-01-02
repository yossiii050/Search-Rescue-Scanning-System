import {
  ApiError,
  type ApiClientConfig,
  createCoverageClient,
  createOperationsClient,
  type CoverageApiClient,
  createTelemetryClient,
  type FetchLike,
  type OperationsApiClient,
  type TelemetryApiClient,
} from '@sar/api-client';
import type {
  DownlinkAck,
  FieldIncident as ContractFieldIncident,
  FieldParticipationView as ContractFieldParticipationView,
  GeoJsonGeometry,
  LocationBatch,
  Participation as ContractParticipation,
  PriorityEvent,
  PriorityEventResult,
} from '@sar/contracts';
import type { ClockSkewMonitor } from '../clock-skew';
import type { ParticipationState } from '../codes';
import {
  type ChangeStateRequest,
  type FieldBatchResult,
  type FieldDownlink,
  type FieldSubject,
  type FieldGateway,
  type FieldIncident,
  type FieldParticipationView,
  type InvitableList,
  type JoinDecision,
  type JoinRequestItem,
  type OutcomeReport,
  type RosterMember,
  type TaskDistribution,
  type AssignmentResponse,
  GatewayError,
  type GeoPolygon,
  type JoinRequest,
  type LonLat,
  NetworkError,
  type OwnCoverageArea,
  type Participation,
  type UploadOptions,
} from './field-gateway';

/*
 * HttpFieldGateway (S8-12, ADR-0026 rule 5): the `FieldGateway` on the generated clients of `packages/api-client`
 * (AGENTS.md rule 4: no hand-written HTTP for backend endpoints). ICD-001 §2 to §4.3 go to the telemetry client,
 * ICD-004 v0.7 §1.21 to the operations client. This file maps the generated contract types to the core's types and
 * the HTTP failures to `GatewayError` and `NetworkError`; the core and the screens do not change.
 */

export interface HttpFieldGatewayOptions {
  /** Base URL of the edge gateway; empty for the page's own origin (the app is served behind the edge). */
  baseUrl: string;
  /** The user's access token (S8-06 gives it from the session); null sends no token, and the server answers `401`. */
  getAccessToken: () => Promise<string | null>;
  /** Tests pass the mocked server here; default `globalThis.fetch`. */
  fetch?: FetchLike;
  /** A request without an answer after this long counts as a network failure and is retried (default 30 s). */
  requestTimeoutMs?: number;
  /**
   * Reads `BatchResult.serverTime` of every first upload, not of a repeated batch (OQ-200), for the clock skew warning
   * (S9-07, ICD-001 §2.4, §5).
   */
  clockSkew?: Pick<ClockSkewMonitor, 'observeRequest'>;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/** Reason code for a failure without a Problem body (a `401` from the token check has none). */
function reasonForStatus(status: number): string {
  if (status === 401) return 'auth.unauthenticated';
  if (status === 429) return 'rate.limited';
  if (status >= 500) return 'server.unavailable';
  return 'unknown';
}

function toGatewayError(error: unknown): Error {
  if (error instanceof ApiError)
    return new GatewayError(
      error.status,
      error.reasonCode ?? reasonForStatus(error.status),
      error.problem?.data ?? {},
    );
  // `fetch` rejects (offline, DNS, CORS, abort by the timeout): the server was not reached (ICD-001 §2.6).
  return new NetworkError(error instanceof Error ? error.message : undefined);
}

const lonLat = (position: readonly number[]): LonLat => [position[0]!, position[1]!];

/**
 * The area as the core draws it: a `Polygon` as is; a `MultiPolygon` by its first polygon; another geometry has no
 * area (OQ-146: §1.21 allows any GeoJSON geometry, the core's types and the map draw one polygon).
 */
function polygonOf(geometry: GeoJsonGeometry | undefined): GeoPolygon | undefined {
  if (geometry?.type === 'Polygon')
    return { type: 'Polygon', coordinates: geometry.coordinates.map((ring) => ring.map(lonLat)) };
  if (geometry?.type === 'MultiPolygon' && geometry.coordinates[0])
    return {
      type: 'Polygon',
      coordinates: geometry.coordinates[0].map((ring) => ring.map(lonLat)),
    };
  return undefined;
}

const rings = (polygon: readonly (readonly (readonly number[])[])[]) =>
  polygon.map((ring) => ring.map(lonLat));

/** A coverage geometry as the core draws it, every polygon of it; another geometry has no area. */
function areaOf(geometry: GeoJsonGeometry): OwnCoverageArea['geometry'] | undefined {
  if (geometry.type === 'Polygon')
    return { type: 'Polygon', coordinates: rings(geometry.coordinates) };
  if (geometry.type === 'MultiPolygon')
    return { type: 'MultiPolygon', coordinates: geometry.coordinates.map(rings) };
  return undefined;
}

/** Participation states are an open catalog: an unknown one is shown with the generic text (`fieldCodeKey`). */
const state = (code: string) => code as ParticipationState;

function toParticipation(p: ContractParticipation): Participation {
  return {
    participationId: p.participationId,
    incidentId: p.incidentId,
    displayName: p.displayName,
    state: state(p.state),
    trustLevel: p.trustLevel,
    isSimulated: p.isSimulated,
    version: p.version,
    ...(p.qualifications ? { qualifications: p.qualifications } : {}),
    ...(p.teamId ? { teamId: p.teamId } : {}),
    ...(p.taskId ? { taskId: p.taskId } : {}),
    ...(p.endReason ? { endReason: p.endReason } : {}),
    ...(p.appointments ? { appointments: p.appointments } : {}),
  };
}

function toFieldIncident(i: ContractFieldIncident): FieldIncident {
  return {
    incidentId: i.incidentId,
    name: i.name,
    type: i.type,
    mode: i.mode,
    acceptingJoins: i.acceptingJoins,
    openedAt: i.openedAt,
    ...(i.myParticipation
      ? {
          myParticipation: {
            participationId: i.myParticipation.participationId,
            state: state(i.myParticipation.state),
            version: i.myParticipation.version,
          },
        }
      : {}),
  };
}

function toView(v: ContractFieldParticipationView): FieldParticipationView {
  const searchArea = polygonOf(v.incident.searchArea);
  const taskArea = v.assignment ? polygonOf(v.assignment.geometry) : undefined;
  return {
    participation: toParticipation(v.participation),
    incident: {
      incidentId: v.incident.incidentId,
      mode: v.incident.mode,
      name: v.incident.name,
      ...(v.incident.subStatus ? { subStatus: v.incident.subStatus } : {}),
      ...(searchArea ? { searchArea } : {}),
      ...(v.incident.searchAreaShape ? { searchAreaShape: v.incident.searchAreaShape } : {}),
    },
    ...(v.team ? { team: v.team } : {}),
    ...(v.invitations
      ? {
          invitations: v.invitations.map((i) => ({
            invitationId: i.invitationId,
            teamName: i.teamName,
            teamVersion: i.teamVersion,
          })),
        }
      : {}),
    // OQ-146: an assignment without an area cannot be drawn or swept; it is left out until the types allow it.
    ...(v.assignment && taskArea
      ? {
          assignment: {
            assignmentId: v.assignment.assignmentId,
            taskId: v.assignment.taskId,
            taskName: v.assignment.taskName,
            geometry: taskArea,
            sweepWidthM: v.assignment.sweepWidthM,
            state: v.assignment.state,
            ...(v.assignment.taskVersion !== undefined
              ? { taskVersion: v.assignment.taskVersion }
              : {}),
            ...(v.assignment.assigneeKind !== undefined
              ? { assigneeKind: v.assignment.assigneeKind }
              : {}),
            ...(v.assignment.instructions !== undefined
              ? { instructions: v.assignment.instructions }
              : {}),
          },
        }
      : {}),
    fieldDataAvailable: v.fieldDataAvailable,
  };
}

export class HttpFieldGateway implements FieldGateway {
  private readonly telemetry: TelemetryApiClient;
  private readonly operations: OperationsApiClient;
  private readonly coverage: CoverageApiClient;
  private readonly timeoutMs: number;
  private readonly clockSkew: HttpFieldGatewayOptions['clockSkew'];

  constructor(options: HttpFieldGatewayOptions) {
    const config: ApiClientConfig = {
      baseUrl: options.baseUrl,
      getAccessToken: async () => (await options.getAccessToken()) ?? undefined,
      // Server data is live, and subject data must not stay on the phone in the browser's HTTP cache (FR-1009 AC 1),
      // which the server otherwise allows for the photo (`Cache-Control: private`).
      fetch: (input, init) =>
        (options.fetch ?? globalThis.fetch.bind(globalThis))(input, { ...init, cache: 'no-store' }),
    };
    this.telemetry = createTelemetryClient(config);
    this.operations = createOperationsClient(config);
    this.coverage = createCoverageClient(config);
    this.timeoutMs = options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.clockSkew = options.clockSkew;
  }

  // ---- ICD-001 ------------------------------------------------------------------------------------------------

  uploadBatch(batch: LocationBatch, options: UploadOptions = {}): Promise<FieldBatchResult> {
    // The downlink may carry types newer than the contract (OQ-061): `FieldBatchResult` reads them as such.
    const upload = () =>
      this.call(
        (signal) =>
          this.telemetry.uploadLocationBatch(batch, { signal }) as Promise<FieldBatchResult>,
      );
    // The `serverTime` of a replayed result is from the first upload, not from now (S10-04, OQ-200).
    return this.clockSkew && !options.repeated
      ? this.clockSkew.observeRequest(upload, (result) => result.serverTime)
      : upload();
  }

  sendPriorityEvent(event: PriorityEvent): Promise<PriorityEventResult> {
    return this.call((signal) => this.telemetry.sendPriorityEvent(event, { signal }));
  }

  pullDownlink(participationId: string, afterSeq?: number): Promise<FieldDownlink> {
    const query = { participationId, ...(afterSeq === undefined ? {} : { afterSeq }) };
    return this.call(
      (signal) => this.telemetry.pullDownlink(query, { signal }) as Promise<FieldDownlink>,
    );
  }

  ackDownlink(ack: DownlinkAck): Promise<void> {
    return this.call((signal) => this.telemetry.acknowledgeDownlink(ack, { signal }));
  }

  // ---- ICD-004 v0.7 §1.21 -------------------------------------------------------------------------------------

  async listIncidents(): Promise<{ items: FieldIncident[] }> {
    const page = await this.call((signal) => this.operations.listFieldIncidents({ signal }));
    return { items: page.items.map(toFieldIncident) };
  }

  async requestJoin(incidentId: string, request: JoinRequest): Promise<Participation> {
    const body = {
      requestId: request.requestId,
      dataNoticeAcceptedAt: request.dataNoticeAcceptedAt,
      ...(request.batteryPctAtJoin === undefined
        ? {}
        : { batteryPctAtJoin: request.batteryPctAtJoin }),
    };
    return toParticipation(
      await this.call((signal) => this.operations.joinIncident(incidentId, body, { signal })),
    );
  }

  async getParticipation(participationId: string): Promise<FieldParticipationView> {
    return toView(
      await this.call((signal) =>
        this.operations.getFieldParticipation(participationId, { signal }),
      ),
    );
  }

  async getOwnCoverage(participationId: string): Promise<{ items: OwnCoverageArea[] }> {
    const coverage = await this.call((signal) =>
      this.coverage.getOwnCoverage(participationId, { signal }),
    );
    return {
      items: coverage.items.flatMap((item) => {
        const geometry = areaOf(item.geometry);
        return geometry ? [{ quality: item.quality, geometry }] : [];
      }),
    };
  }

  async changeState(participationId: string, request: ChangeStateRequest): Promise<Participation> {
    const body = { targetState: request.targetState, expectedVersion: request.expectedVersion };
    return toParticipation(
      await this.call((signal) =>
        this.operations.changeParticipationState(participationId, body, { signal }),
      ),
    );
  }

  async respondToAssignment(assignmentId: string, request: AssignmentResponse): Promise<void> {
    const body = {
      accept: request.accept,
      expectedVersion: request.expectedVersion,
      ...(request.reason !== undefined ? { reason: request.reason } : {}),
    };
    await this.call((signal) =>
      this.operations.respondToAssignment(assignmentId, body, { signal }),
    );
  }

  // The extra contract fields (version, resolution) are unused here; the server omits what the tier may not see.
  listSubjects(incidentId: string): Promise<{ items: FieldSubject[] }> {
    return this.call((signal) => this.operations.listSubjects(incidentId, { signal }));
  }

  getSubjectPhoto(subjectId: string): Promise<Blob> {
    return this.call((signal) => this.operations.getSubjectPhoto(subjectId, { signal }));
  }

  async reportOutcome(assignmentId: string, report: OutcomeReport): Promise<void> {
    const body = {
      outcome: report.outcome,
      expectedVersion: report.expectedVersion,
      ...(report.reason !== undefined ? { reason: report.reason } : {}),
    };
    await this.call((signal) =>
      this.operations.reportAssignmentOutcome(assignmentId, body, { signal }),
    );
  }

  async respondToInvitation(
    invitationId: string,
    answer: { readonly accept: boolean; readonly expectedVersion: number },
  ): Promise<void> {
    const body = { accept: answer.accept, expectedVersion: answer.expectedVersion };
    await this.call((signal) =>
      this.operations.respondToTeamInvitation(invitationId, body, { signal }),
    );
  }

  async listInvitable(participationId: string): Promise<InvitableList> {
    const list = await this.call((signal) =>
      this.operations.listFieldInvitableParticipants(participationId, { signal }),
    );
    return {
      items: list.items.map((item) => ({
        participationId: item.participationId,
        displayName: item.displayName,
        state: item.state,
      })),
      teamVersion: list.teamVersion,
    };
  }

  async inviteToTeam(
    participationId: string,
    invitation: { readonly participationId: string; readonly expectedVersion: number },
  ): Promise<void> {
    const body = {
      participationId: invitation.participationId,
      expectedVersion: invitation.expectedVersion,
    };
    await this.call((signal) => this.operations.inviteFromField(participationId, body, { signal }));
  }

  async listJoinRequests(participationId: string): Promise<{ items: JoinRequestItem[] }> {
    const list = await this.call((signal) =>
      this.operations.listFieldJoinRequests(participationId, { signal }),
    );
    return {
      items: list.items.map((item) => ({
        participationId: item.participationId,
        displayName: item.displayName,
        requestedAt: item.requestedAt,
        version: item.version,
      })),
    };
  }

  async decideJoinRequest(
    participationId: string,
    requestParticipationId: string,
    decision: JoinDecision,
  ): Promise<void> {
    const body = { expectedVersion: decision.expectedVersion };
    await this.call((signal) =>
      decision.approve
        ? this.operations.approveFieldJoinRequest(participationId, requestParticipationId, body, {
            signal,
          })
        : this.operations.rejectFieldJoinRequest(participationId, requestParticipationId, body, {
            signal,
          }),
    );
  }

  async getRoster(participationId: string): Promise<{ items: RosterMember[] }> {
    const roster = await this.call((signal) =>
      this.operations.getFieldRoster(participationId, { signal }),
    );
    return {
      items: roster.items.map((m) => ({
        participationId: m.participationId,
        displayName: m.displayName,
        state: m.state,
        commStatus: m.commStatus,
        inDistress: m.inDistress,
        ...(m.phone !== undefined ? { phone: m.phone } : {}),
        ...(m.batteryCritical !== undefined ? { batteryCritical: m.batteryCritical } : {}),
        ...(m.lowAccuracy !== undefined ? { lowAccuracy: m.lowAccuracy } : {}),
        ...(m.position
          ? {
              position: {
                lat: m.position.lat,
                lon: m.position.lon,
                horizontalAccuracyM: m.position.horizontalAccuracyM,
              },
            }
          : {}),
        ...(m.positionTime !== undefined ? { positionTime: m.positionTime } : {}),
        ...(m.taskId !== undefined ? { taskId: m.taskId } : {}),
        ...(m.assignment !== undefined ? { assignment: m.assignment } : {}),
      })),
    };
  }

  async distributeTask(participationId: string, request: TaskDistribution): Promise<void> {
    const body = {
      assignmentId: request.assignmentId,
      participationId: request.participationId,
      onTask: request.onTask,
      expectedVersion: request.expectedVersion,
    };
    await this.call((signal) =>
      this.operations.distributeFieldTask(participationId, body, { signal }),
    );
  }

  /** One request with the timeout; every failure leaves as `GatewayError` or `NetworkError`. */
  private async call<T>(request: (signal: AbortSignal) => Promise<T>): Promise<T> {
    try {
      return await request(AbortSignal.timeout(this.timeoutMs));
    } catch (error) {
      throw toGatewayError(error);
    }
  }
}
