import type { LocationBatch, LocationReport } from '@sar/contracts';
import {
  type FieldBatchResult,
  type FieldGateway,
  GatewayError,
  isRetryable,
  reasonCodeOf,
  isBlockedCode,
} from '../gateway/field-gateway';
import type { LocationSample } from '../location/location-feed';
import { type Clock, toIso } from '../platform/clock';
import type { KeyValueStorage } from '../platform/storage';

/*
 * Routine channel (ICD-001 §2): reports and sequence numbers are durable before upload. Batches contain one
 * participation and source, ascending seq, at most 500 reports, and keep their id until a response resolves them.
 */

const MAX_REPORTS = 500;
const NOT_FOUND_RETRY_MS = 60_000;
const SOURCE_ID_KEY = 'device.sourceId';
const NEXT_SEQ_KEY = 'device.nextSeq';
const BUFFER_PREFIX = 'telemetry.report.';
const PENDING_BATCH_KEY = 'telemetry.pendingBatch';
const NOT_FOUND_SINCE_KEY = 'telemetry.notFoundSince';

interface BufferedReport {
  readonly participationId: string;
  readonly report: LocationReport;
}

interface PendingBatch {
  batchId: string;
  readonly participationId: string;
  readonly reports: LocationReport[];
  /**
   * False until the first upload with this `batchId`; stored before that upload, so it holds after a reload. A batch
   * stored by an earlier version has no mark and counts as sent.
   */
  sent?: boolean;
}

export interface UplinkDeps {
  gateway: FieldGateway;
  clock: Clock;
  storage: KeyValueStorage;
  newId: () => string;
  appVersion: string;
  /** Every `200` carries a downlink: process it before anything else (ICD-001 §2.4). */
  onResult(result: FieldBatchResult, participationId: string): void | Promise<void>;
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
  private writeChain: Promise<void> = Promise.resolve();
  private writeError: unknown = null;
  private sourceIdValue = '';
  lastUploadAt: string | null = null;

  constructor(private readonly deps: UplinkDeps) {}

  /** Reads or creates the stable installation id, buffered reports, and the next never-reused seq. */
  async init(): Promise<void> {
    const { storage, newId } = this.deps;
    const storedSourceId = await storage.get<string>(SOURCE_ID_KEY);
    this.sourceIdValue = storedSourceId ?? `web-${newId()}`;
    const [storedNextSeq, reports, pending, notFoundSince] = await Promise.all([
      storage.get<number>(NEXT_SEQ_KEY),
      storage.entries<BufferedReport>(BUFFER_PREFIX),
      storage.get<PendingBatch>(PENDING_BATCH_KEY),
      storage.get<number>(NOT_FOUND_SINCE_KEY),
    ]);
    this.buffer = reports.map(({ value }) => value).sort((a, b) => a.report.seq - b.report.seq);
    this.pending = pending ?? null;
    this.notFoundSince = notFoundSince ?? null;
    this.nextSeq = Math.max(storedNextSeq ?? 0, ...this.buffer.map(({ report }) => report.seq + 1));
    if (!storedSourceId || this.nextSeq !== storedNextSeq)
      await storage.setMany([
        { key: SOURCE_ID_KEY, value: this.sourceIdValue },
        { key: NEXT_SEQ_KEY, value: this.nextSeq },
      ]);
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

  /** Buffers one sampled fix. The report and incremented seq are committed in one storage transaction. */
  async add(
    participationId: string,
    sample: LocationSample,
    power: { readonly batteryPct?: number; readonly isCharging?: boolean } = {},
  ): Promise<void> {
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
      ...power,
    };
    this.nextSeq += 1;
    const entry = { participationId, report } satisfies BufferedReport;
    this.buffer.push(entry);
    const write = this.enqueueWrite(() =>
      this.deps.storage.setMany([
        { key: NEXT_SEQ_KEY, value: this.nextSeq },
        { key: this.reportKey(report.seq), value: entry },
      ]),
    );
    this.deps.onChange();
    await write;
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
    await this.writeChain;
    if (this.writeError !== null) {
      await this.persistCurrent();
      this.writeError = null;
    }
    if (this.buffer.length === 0) return 'empty';
    while (this.buffer.length > 0) {
      const outcome = await this.uploadOne();
      if (outcome === 'retry') return 'retry';
    }
    return 'sent';
  }

  private async nextBatch(): Promise<PendingBatch> {
    if (this.pending) return this.pending;
    const participationId = this.buffer[0]!.participationId;
    const reports = this.buffer
      .filter((b) => b.participationId === participationId)
      .slice(0, MAX_REPORTS)
      .map((b) => b.report)
      .sort((a, b) => a.seq - b.seq);
    this.pending = { batchId: this.deps.newId(), participationId, reports, sent: false };
    await this.deps.storage.set(PENDING_BATCH_KEY, this.pending);
    return this.pending;
  }

  private async uploadOne(): Promise<'sent' | 'retry'> {
    const { gateway, clock } = this.deps;
    const pending = await this.nextBatch();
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
    // A repeated `batchId` can be answered with the stored result and its old `serverTime` (ICD-001 §2.3 rule 4).
    const repeated = pending.sent !== false;
    if (!repeated) {
      pending.sent = true;
      await this.deps.storage.set(PENDING_BATCH_KEY, pending);
    }
    let result: FieldBatchResult;
    try {
      result = await gateway.uploadBatch(batch, { repeated });
    } catch (error) {
      return this.failed(pending, error);
    }
    await this.drop(pending);
    this.notFoundSince = null;
    await this.deps.storage.delete(NOT_FOUND_SINCE_KEY);
    this.lastUploadAt = toIso(clock.now());
    this.deps.onReachability(true, null);
    await this.deps.onResult(result, pending.participationId);
    return 'sent';
  }

  private async failed(pending: PendingBatch, error: unknown): Promise<'sent' | 'retry'> {
    const reasonCode = reasonCodeOf(error);
    const reached = error instanceof GatewayError;
    this.deps.onReachability(reached, reasonCode);
    if (isRetryable(error)) return 'retry';
    if (!(error instanceof GatewayError)) return 'retry';
    switch (error.status) {
      case 409: // batch.id-conflict: a new batchId for the same reports.
        pending.batchId = this.deps.newId();
        pending.sent = false;
        await this.deps.storage.set(PENDING_BATCH_KEY, pending);
        return 'retry';
      case 404: {
        // participation.not-found: the read model may lag; retry for 60 s, then treat as ended.
        const now = this.deps.clock.now();
        this.notFoundSince ??= now;
        await this.deps.storage.set(NOT_FOUND_SINCE_KEY, this.notFoundSince);
        if (now - this.notFoundSince < NOT_FOUND_RETRY_MS) return 'retry';
        this.notFoundSince = null;
        await this.deps.storage.delete(NOT_FOUND_SINCE_KEY);
        await this.dropParticipation(pending.participationId);
        this.deps.onForbidden(pending.participationId, 'participation.ended');
        return 'sent';
      }
      case 403:
        // A block is no verdict on the reports: they stay for when the user can sign in again (ADR-0026 rule 6).
        if (isBlockedCode(reasonCode)) return 'retry';
        await this.dropParticipation(pending.participationId);
        this.deps.onForbidden(pending.participationId, reasonCode);
        return 'sent';
      default:
        // 400 / 413: not retried unchanged (ICD-001 §2.6); the reports cannot be accepted as they are.
        await this.drop(pending);
        return 'sent';
    }
  }

  private async drop(pending: PendingBatch): Promise<void> {
    const seqs = new Set(pending.reports.map((r) => r.seq));
    this.buffer = this.buffer.filter((b) => !seqs.has(b.report.seq));
    this.pending = null;
    await this.deps.storage.deleteMany([
      ...[...seqs].map((seq) => this.reportKey(seq)),
      PENDING_BATCH_KEY,
    ]);
    this.deps.onChange();
  }

  private async dropParticipation(participationId: string): Promise<void> {
    const removed = this.buffer.filter((b) => b.participationId === participationId);
    this.buffer = this.buffer.filter((b) => b.participationId !== participationId);
    const dropsPending = this.pending?.participationId === participationId;
    if (dropsPending) this.pending = null;
    await this.deps.storage.deleteMany([
      ...removed.map(({ report }) => this.reportKey(report.seq)),
      ...(dropsPending ? [PENDING_BATCH_KEY] : []),
    ]);
    this.deps.onChange();
  }

  private reportKey(seq: number): string {
    return `${BUFFER_PREFIX}${seq}`;
  }

  private enqueueWrite(operation: () => Promise<void>): Promise<void> {
    const write = this.writeChain.then(operation).catch((error: unknown) => {
      this.writeError = error;
      throw error;
    });
    this.writeChain = write.catch(() => undefined);
    return write;
  }

  /** Repairs a failed write before any request is allowed to leave the device. */
  private async persistCurrent(): Promise<void> {
    await this.deps.storage.setMany([
      { key: SOURCE_ID_KEY, value: this.sourceIdValue },
      { key: NEXT_SEQ_KEY, value: this.nextSeq },
      ...this.buffer.map((entry) => ({ key: this.reportKey(entry.report.seq), value: entry })),
      ...(this.pending ? [{ key: PENDING_BATCH_KEY, value: this.pending }] : []),
    ]);
    if (!this.pending) await this.deps.storage.delete(PENDING_BATCH_KEY);
  }
}
