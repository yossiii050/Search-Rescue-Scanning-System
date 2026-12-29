import { formatIssues, validatorFor, type ValidationResult } from '@sar/contracts';
import { FIELD_CODE_CATALOG, type FieldDownlink, type FieldGateway } from '../core';

/*
 * Contract checks for tests (S8-02 AC 2, S8-12): every LocationBatch, PriorityEvent, DownlinkMessage, ack, and
 * ICD-004 §1.21 request and response that the core produces or consumes is validated against contracts/schemas with
 * the validators of packages/contracts.
 */

const validators = {
  LocationBatch: validatorFor('location', 'LocationBatch'),
  BatchResult: validatorFor('location', 'BatchResult'),
  PriorityEvent: validatorFor('location', 'PriorityEvent'),
  PriorityEventResult: validatorFor('location', 'PriorityEventResult'),
  Downlink: validatorFor('downlink', 'Downlink'),
  DownlinkMessage: validatorFor('downlink', 'DownlinkMessage'),
  DownlinkMessageCommon: validatorFor('downlink', 'DownlinkMessageCommon'),
  DownlinkAck: validatorFor('downlink', 'DownlinkAck'),
  FieldIncidentPage: validatorFor('operations', 'FieldIncidentPage'),
  JoinRequest: validatorFor('operations', 'JoinRequest'),
  Participation: validatorFor('operations', 'Participation'),
  FieldParticipationView: validatorFor('operations', 'FieldParticipationView'),
  ChangeParticipationStateRequest: validatorFor('operations', 'ChangeParticipationStateRequest'),
  FieldRoster: validatorFor('operations', 'FieldRoster'),
  FieldTaskDistributionRequest: validatorFor('operations', 'FieldTaskDistributionRequest'),
  FieldInvitableList: validatorFor('operations', 'FieldInvitableList'),
  InviteToTeamRequest: validatorFor('operations', 'InviteToTeamRequest'),
  FieldJoinRequestList: validatorFor('operations', 'FieldJoinRequestList'),
  RespondToAssignmentRequest: validatorFor('operations', 'RespondToAssignmentRequest'),
  RespondToInvitationRequest: validatorFor('operations', 'RespondToInvitationRequest'),
} as const satisfies Record<string, (data: unknown) => ValidationResult<unknown>>;

export type ContractName = keyof typeof validators;

const KNOWN_DOWNLINK_TYPES = new Set<string>(
  FIELD_CODE_CATALOG.downlinkType.filter((t) => t !== 'unknown'),
);

export function check(name: ContractName, data: unknown): string[] {
  const result = validators[name](data);
  return result.ok ? [] : [`${name}:\n${formatIssues(result.issues)}`];
}

/** One downlink message by itself (a pull, a batch result, or a field hub push, ICD-001 §4.4). */
export function checkDownlinkMessage(message: { type: string }): string[] {
  return KNOWN_DOWNLINK_TYPES.has(message.type)
    ? check('DownlinkMessage', message)
    : check('DownlinkMessageCommon', message);
}

/**
 * A downlink as the client reads it: the object without its messages, and every message by itself. A message of a
 * type the contract does not know yet (OQ-061) must still have the common envelope (`recipientSeq`, `messageId`,
 * `createdAt`, `requiresAck`); it is counted as unknown, not as valid.
 */
function checkDownlink(downlink: FieldDownlink, log: CheckedMessage[]): string[] {
  const issues = check('Downlink', { ...downlink, messages: [] });
  for (const message of downlink.messages) {
    const known = KNOWN_DOWNLINK_TYPES.has(message.type);
    issues.push(...checkDownlinkMessage(message));
    log.push({
      contract: known ? 'DownlinkMessage' : 'unknown-downlink-type',
      direction: 'in',
      data: message,
    });
  }
  return issues;
}

export interface CheckedMessage {
  contract: ContractName | 'unknown-downlink-type';
  direction: 'out' | 'in';
  data: unknown;
}

/** Wraps a gateway: validates every request the core sends and every response it receives. */
export function contractCheckedGateway(inner: FieldGateway): {
  gateway: FieldGateway;
  log: CheckedMessage[];
  issues: string[];
} {
  const log: CheckedMessage[] = [];
  const issues: string[] = [];
  const out = (contract: ContractName, data: unknown) => {
    log.push({ contract, direction: 'out', data: structuredClone(data) });
    issues.push(...check(contract, data));
  };
  const inbound = (contract: ContractName, data: unknown) => {
    log.push({ contract, direction: 'in', data: structuredClone(data) });
    issues.push(...check(contract, data));
  };
  const gateway: FieldGateway = {
    async uploadBatch(batch, options) {
      out('LocationBatch', batch);
      const result = await inner.uploadBatch(batch, options);
      inbound('BatchResult', { ...result, downlink: { ...result.downlink, messages: [] } });
      issues.push(...checkDownlink(result.downlink, log));
      return result;
    },
    async sendPriorityEvent(event) {
      out('PriorityEvent', event);
      const result = await inner.sendPriorityEvent(event);
      inbound('PriorityEventResult', result);
      return result;
    },
    async pullDownlink(participationId, afterSeq) {
      const result = await inner.pullDownlink(participationId, afterSeq);
      issues.push(...checkDownlink(result, log));
      return result;
    },
    async ackDownlink(ack) {
      out('DownlinkAck', ack);
      return inner.ackDownlink(ack);
    },
    async listIncidents() {
      const page = await inner.listIncidents();
      inbound('FieldIncidentPage', page);
      return page;
    },
    async requestJoin(incidentId, request) {
      out('JoinRequest', request);
      const participation = await inner.requestJoin(incidentId, request);
      inbound('Participation', participation);
      return participation;
    },
    async getParticipation(participationId) {
      const view = await inner.getParticipation(participationId);
      inbound('FieldParticipationView', view);
      return view;
    },
    async changeState(participationId, request) {
      out('ChangeParticipationStateRequest', request);
      const participation = await inner.changeState(participationId, request);
      inbound('Participation', participation);
      return participation;
    },
    async respondToAssignment(assignmentId, request) {
      out('RespondToAssignmentRequest', request);
      await inner.respondToAssignment(assignmentId, request);
    },
    async getRoster(participationId) {
      const roster = await inner.getRoster(participationId);
      inbound('FieldRoster', roster);
      return roster;
    },
    async distributeTask(participationId, request) {
      inbound('FieldTaskDistributionRequest', request);
      await inner.distributeTask(participationId, request);
    },
    async listInvitable(participationId) {
      const list = await inner.listInvitable(participationId);
      inbound('FieldInvitableList', list);
      return list;
    },
    async inviteToTeam(participationId, invitation) {
      out('InviteToTeamRequest', invitation);
      await inner.inviteToTeam(participationId, invitation);
    },
    async listJoinRequests(participationId) {
      const list = await inner.listJoinRequests(participationId);
      inbound('FieldJoinRequestList', list);
      return list;
    },
    async getOwnCoverage(participationId) {
      // The core keeps only the quality and the geometry, so there is no contract shape left to check here.
      return inner.getOwnCoverage(participationId);
    },
    listSubjects: (incidentId) => inner.listSubjects(incidentId),
    getSubjectPhoto: (subjectId) => inner.getSubjectPhoto(subjectId),
    reportOutcome: (assignmentId, report) => inner.reportOutcome(assignmentId, report),
    async respondToInvitation(invitationId, answer) {
      out('RespondToInvitationRequest', answer);
      await inner.respondToInvitation(invitationId, answer);
    },
    decideJoinRequest: (participationId, requestParticipationId, decision) =>
      inner.decideJoinRequest(participationId, requestParticipationId, decision),
  };
  return { gateway, log, issues };
}
