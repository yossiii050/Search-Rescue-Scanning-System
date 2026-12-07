import type { LocationBatch, LocationReport } from '@sar/contracts';
import {
  type FieldBatchResult,
  type FieldGateway,
  GatewayError,
  isRetryable,
  reasonCodeOf,
} from '../gateway/field-gateway';
import type { LocationSample } from '../location/location-feed';
import { type Clock, toIso } from '../platform/clock';
import type { KeyValueStorage } from '../platform/storage';

/*
 * Routine channel (ICD-001 §2): the device buffer and the batch upload. S8-04 moves the buffer to IndexedDB and adds
 * sampling by `samplingIntervalSec`; the rules below already follow the contract: one participation and one source
 * per batch, ascending `seq`, at most 500 reports, the same `batchId` on every retry of the same reports, every
 * report of the batch deleted on `200` (accepted, duplicate, rejected).
 */

const MAX_REPORTS = 500;
const NOT_FOUND_RETRY_MS = 60_000;
const SOURCE_ID_KEY = 'device.sourceId';
const NEXT_SEQ_KEY = 'device.nextSeq';

interface BufferedReport {
  readonly participationId: string;
  readonly report: LocationReport;
}

interface PendingBatch {
  batchId: string;
  readonly participationId: string;
  readonly reports: LocationReport[];
}

export interface UplinkDeps {
  gateway: FieldGateway;
  clock: Clock;
  storage: KeyValueStorage;
  newId: () => string;
  appVersion: string;
  /** Every `200` carries a downlink: process it before anything else (ICD-001 §2.4). */
  onResult(result: FieldBatchResult): void;
  /** `403` (ICD-001 §2.6): stop collection for the participation and pull the downlink. */
  onForbidden(participationId: string, reasonCode: string): void;
  /** Called after every attempt: true when the server was reached. */
  onReachability(reached: boolean, reasonCode: string | null): void;
  onChange(): void;
}

export type FlushOutcome = 'empty' | 'sent' | 'retry';

export class Uplink {
  private buffer: BufferedReport[] = [];
  private pending: PendingBatch | null = null;
  private nextSeq = 0;
  private notFoundSince: number | null = null;
  private flushing: Promise<FlushOutcome> | null = null;
  private sourceIdValue = '';
  lastUploadAt: string | null = null;

  constructor(private readonly deps: UplinkDeps) {}

  /** Reads (or creates once per installation) the `sourceId` and the next `seq` (ICD-001 README: never reused). */
  async init(): Promise<void> {
    const { storage, newId } = this.deps;
    const stored = await storage.get<string>(SOURCE_ID_KEY);
    this.sourceIdValue = stored ?? `web-${newId()}`;
    if (!stored) await storage.set(SOURCE_ID_KEY, this.sourceIdValue);
    this.nextSeq = (await storage.get<number>(NEXT_SEQ_KEY)) ?? 0;
  }

  get sourceId(): string {
    return this.sourceIdValue;
  }

  get count(): number {
    return this.buffer.length;
  }

  get sending(): boolean {
    return this.flushing !== null;
  }

  /** Buffers one report of a fix for a participation. */
  add(participationId: string, sample: LocationSample): void {
    const report: LocationReport = {
      seq: this.nextSeq,
      deviceTime: toIso(sample.deviceTime),
      lat: sample.lat,
      lon: sample.lon,
      horizontalAccuracyM: Math.max(sample.accuracyM, 0.1),
      ...(sample.speedMps === undefined ? {} : { speedMps: Math.max(0, sample.speedMps) }),
      ...(sample.headingDeg === undefined
        ? {}
        : { headingDeg: ((sample.headingDeg % 360) + 360) % 360 }),
      ...(sample.altitudeM === undefined
        ? {}
        : { altitudeM: sample.altitudeM, altitudeReference: 'unknown' }),
      positionSource: 'gnss',
    };
    this.nextSeq += 1;
    void this.deps.storage.set(NEXT_SEQ_KEY, this.nextSeq);
    this.buffer.push({ participationId, report });
    this.deps.onChange();
  }

  /** Uploads the buffer batch by batch (single flight). `retry` means the caller should back off. */
  flush(): Promise<FlushOutcome> {
    this.flushing ??= this.flushAll().finally(() => {
      this.flushing = null;
      this.deps.onChange();
    });
    this.deps.onChange();
    return this.flushing;
  }

  private async flushAll(): Promise<FlushOutcome> {
    if (this.buffer.length === 0) return 'empty';
    while (this.buffer.length > 0) {
      const outcome = await this.uploadOne();
      if (outcome === 'retry') return 'retry';
    }
    return 'sent';
  }

  private nextBatch(): PendingBatch {
    if (this.pending) return this.pending;
    const participationId = this.buffer[0]!.participationId;
    const reports = this.buffer
      .filter((b) => b.participationId === participationId)
      .slice(0, MAX_REPORTS)
      .map((b) => b.report)
      .sort((a, b) => a.seq - b.seq);
    this.pending = { batchId: this.deps.newId(), participationId, reports };
    return this.pending;
  }

  private async uploadOne(): Promise<'sent' | 'retry'> {
    const { gateway, clock } = this.deps;
    const pending = this.nextBatch();
    const batch: LocationBatch = {
      batchId: pending.batchId,
      participationId: pending.participationId,
      sourceId: this.sourceIdValue,
      sourceType: 'phone',
      precisionClass: 'consumer-gnss',
      clientInfo: { appVersion: this.deps.appVersion, platform: 'web' },
      sentAt: toIso(clock.now()),
      reports: pending.reports as LocationBatch['reports'],
    };
    try {
      const result = await gateway.uploadBatch(batch);
      this.drop(pending);
      this.notFoundSince = null;
      this.lastUploadAt = toIso(clock.now());
      this.deps.onReachability(true, null);
      this.deps.onResult(result);
      return 'sent';
    } catch (error) {
      return this.failed(pending, error);
    }
  }

  private failed(pending: PendingBatch, error: unknown): 'sent' | 'retry' {
    const reasonCode = reasonCodeOf(error);
    const reached = error instanceof GatewayError;
    this.deps.onReachability(reached, reasonCode);
    if (isRetryable(error)) return 'retry';
    if (!(error instanceof GatewayError)) return 'retry';
    switch (error.status) {
      case 409: // batch.id-conflict: a new batchId for the same reports.
        pending.batchId = this.deps.newId();
        return 'retry';
      case 404: {
        // participation.not-found: the read model may lag; retry for 60 s, then treat as ended.
        const now = this.deps.clock.now();
        this.notFoundSince ??= now;
        if (now - this.notFoundSince < NOT_FOUND_RETRY_MS) return 'retry';
        this.notFoundSince = null;
        this.dropParticipation(pending.participationId);
        this.deps.onForbidden(pending.participationId, 'participation.ended');
        return 'sent';
      }
      case 403:
        this.dropParticipation(pending.participationId);
        this.deps.onForbidden(pending.participationId, reasonCode);
        return 'sent';
      default:
        // 400 / 413: not retried unchanged (ICD-001 §2.6); the reports cannot be accepted as they are.
        this.drop(pending);
        return 'sent';
    }
  }

  private drop(pending: PendingBatch): void {
    const seqs = new Set(pending.reports.map((r) => r.seq));
    this.buffer = this.buffer.filter((b) => !seqs.has(b.report.seq));
    this.pending = null;
    this.deps.onChange();
  }

  private dropParticipation(participationId: string): void {
    this.buffer = this.buffer.filter((b) => b.participationId !== participationId);
    this.pending = null;
    this.deps.onChange();
  }
}
