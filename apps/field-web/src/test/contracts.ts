import { formatIssues, validatorFor, type ValidationResult } from '@sar/contracts';
import { FIELD_CODE_CATALOG, type FieldDownlink, type FieldGateway } from '../core';

/*
 * Contract checks for tests (S8-02 AC 2): every LocationBatch, PriorityEvent, DownlinkMessage, and ack that the core
 * produces or consumes is validated against contracts/schemas with the validators of packages/contracts.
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
} as const satisfies Record<string, (data: unknown) => ValidationResult<unknown>>;

export type ContractName = keyof typeof validators;

const KNOWN_DOWNLINK_TYPES = new Set<string>(
  FIELD_CODE_CATALOG.downlinkType.filter((t) => t !== 'unknown'),
);

export function check(name: ContractName, data: unknown): string[] {
  const result = validators[name](data);
  return result.ok ? [] : [`${name}:\n${formatIssues(result.issues)}`];
}

/**
 * A downlink as the client reads it: the object without its messages, and every message by itself. A message of a
 * type the contract does not know yet (OQ-061) must still have the common envelope (`recipientSeq`, `messageId`,
 * `createdAt`, `requiresAck`); it is counted as unknown, not as valid.
 */
function checkDownlink(downlink: FieldDownlink, log: CheckedMessage[]): string[] {
  const issues = check('Downlink', { ...downlink, messages: [] });
  for (const message of downlink.messages) {
    if (KNOWN_DOWNLINK_TYPES.has(message.type)) {
      issues.push(...check('DownlinkMessage', message));
      log.push({ contract: 'DownlinkMessage', direction: 'in', data: message });
    } else {
      issues.push(...check('DownlinkMessageCommon', message));
      log.push({ contract: 'unknown-downlink-type', direction: 'in', data: message });
    }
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
    async uploadBatch(batch) {
      out('LocationBatch', batch);
      const result = await inner.uploadBatch(batch);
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
    listIncidents: () => inner.listIncidents(),
    requestJoin: (incidentId, request) => inner.requestJoin(incidentId, request),
    getParticipation: (participationId) => inner.getParticipation(participationId),
    changeState: (participationId, request) => inner.changeState(participationId, request),
  };
  return { gateway, log, issues };
}
