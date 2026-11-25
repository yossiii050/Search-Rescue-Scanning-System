// Deterministic Sprint 1 MockFixture generator (ICD-002, ADR-0011, NFR-402, NFR-1105).

import type {
  AnyLiveMessage,
  FixtureMessage,
  IncidentSummary,
  LatLon,
  LiveMessageCommStatus,
  LiveMessagePositions,
  MockFixture,
  ParticipantPosition,
  ParticipantSummary,
  TelemetrySnapshotItem,
} from '@sar/contracts';
import {
  buildCirclePolygon,
  destinationPoint,
  haversineDistanceM,
  initialBearingDeg,
  roundFixed,
} from './geo.js';
import {
  DEFAULT_OPTIONS,
  formatStrictTime,
  parseStrictTimeMs,
  validateOptions,
  type FixtureOptions,
  type ValidationMode,
} from './options.js';
import { createRng, type SeededRng } from './prng.js';

/** Position sampling and upload interval per simulated participant (ms). */
export const UPLOAD_INTERVAL_MS = 5_000;

/** Gateway batching window for `participant.positions.v1` (ICD-002 §5.1). */
export const GATEWAY_BATCH_WINDOW_MS = 500;

/** Horizontal accuracy threshold above which `lowAccuracy` is true (NFR-402 default). */
export const LOW_ACCURACY_THRESHOLD_M = 20;

/** Horizontal accuracy rejection ceiling (NFR-402 default). */
export const REJECTION_ACCURACY_M = 50;

/** T1 silence threshold for `no-comms`: 3 x upload interval (NFR-402 default). */
export const T1_NO_COMMS_MS = 3 * UPLOAD_INTERVAL_MS;

/** T2 silence threshold for `lost-contact`: 10 minutes (NFR-402 default). */
export const T2_LOST_CONTACT_MS = 10 * 60 * 1000;

/** Walking speed bounds (m/s). */
export const WALK_SPEED_MIN_MPS = 0.8;
export const WALK_SPEED_MAX_MPS = 1.6;

// Internal speed range leaves margin so 6-decimal coordinate rounding still stays within [0.8, 1.6] m/s.
const TARGET_SPEED_MIN_MPS = 0.88;
const TARGET_SPEED_MAX_MPS = 1.52;
const MAX_TURN_RAD = 0.45;
const CIRCLE_SAFE_RADIUS_RATIO = 0.97;

const SNAPSHOT_AS_OF_SEQ = 1;

interface SimulatedParticipant {
  index: number;
  participationId: string;
  displayName: string;
  x: number;
  y: number;
  latLon: LatLon;
  headingRad: number;
  speedMps: number;
  initialBatteryPct: number;
  batteryDrainPerHour: number;
  phaseMs: number;
  isSilent: boolean;
  hasInitialPosition: boolean;
  lastDeviceOffsetMs: number | undefined;
  lastReceivedOffsetMs: number | undefined;
}

interface ScheduledCommStatus {
  offsetMs: number;
  participationId: string;
  commStatus: 'no-comms' | 'lost-contact';
  lastDataReceivedAt: string;
}

function localToRoundedLatLon(center: LatLon, x: number, y: number): LatLon {
  const dist = Math.hypot(x, y);
  const bearing = Math.atan2(x, y);
  const pt = destinationPoint(center, dist, bearing);
  return {
    lat: roundFixed(pt.lat, 6),
    lon: roundFixed(pt.lon, 6),
  };
}

function normalizeHeadingDeg(deg: number): number {
  const normalized = roundFixed(((deg % 360) + 360) % 360, 1);
  return normalized >= 360 ? 0 : normalized;
}

function sampleAccuracy(
  rng: SeededRng,
  allowDegraded: boolean,
): {
  horizontalAccuracyM: number;
  lowAccuracy: boolean;
} {
  let horizontalAccuracyM: number;
  if (allowDegraded) {
    const roll = rng.next();
    if (roll < 0.05) {
      // Occasional degraded accuracy above NFR-402 low-accuracy (20 m) and below rejection (50 m).
      horizontalAccuracyM = roundFixed(rng.float(20.5, 42.0), 1);
    } else if (roll < 0.08) {
      horizontalAccuracyM = roundFixed(rng.float(12.1, 19.8), 1);
    } else {
      horizontalAccuracyM = roundFixed(rng.float(5.0, 12.0), 1);
    }
  } else {
    horizontalAccuracyM = roundFixed(rng.float(5.0, 12.0), 1);
  }
  return {
    horizontalAccuracyM,
    lowAccuracy: horizontalAccuracyM > LOW_ACCURACY_THRESHOLD_M,
  };
}

function stepRandomWalk(
  participant: SimulatedParticipant,
  dtSec: number,
  center: LatLon,
  safeRadiusM: number,
  rng: SeededRng,
): { latLon: LatLon; speedMps: number; headingDeg: number } {
  const prevLatLon = participant.latLon;

  let headingRad = participant.headingRad + rng.float(-MAX_TURN_RAD, MAX_TURN_RAD);
  const targetSpeed = Math.max(
    TARGET_SPEED_MIN_MPS,
    Math.min(TARGET_SPEED_MAX_MPS, participant.speedMps + rng.float(-0.14, 0.14)),
  );
  const stepDist = targetSpeed * dtSec;

  // Geographic heading: 0 = North (+y), pi/2 = East (+x).
  let nx = participant.x + stepDist * Math.sin(headingRad);
  let ny = participant.y + stepDist * Math.cos(headingRad);

  if (Math.hypot(nx, ny) > safeRadiusM) {
    // Steer back inward toward the interior of the circle.
    const inwardRad = Math.atan2(-participant.x, -participant.y);
    headingRad = inwardRad + rng.float(-0.45, 0.45);
    nx = participant.x + stepDist * Math.sin(headingRad);
    ny = participant.y + stepDist * Math.cos(headingRad);

    if (Math.hypot(nx, ny) > safeRadiusM) {
      headingRad = inwardRad;
      nx = participant.x + stepDist * Math.sin(headingRad);
      ny = participant.y + stepDist * Math.cos(headingRad);
    }
  }

  const nextLatLon = localToRoundedLatLon(center, nx, ny);
  const actualDistM = haversineDistanceM(prevLatLon, nextLatLon);
  const actualSpeedMps = roundFixed(actualDistM / dtSec, 2);
  const actualBearingDeg =
    actualDistM > 0
      ? normalizeHeadingDeg(initialBearingDeg(prevLatLon, nextLatLon))
      : normalizeHeadingDeg((headingRad * 180) / Math.PI);

  participant.x = nx;
  participant.y = ny;
  participant.latLon = nextLatLon;
  participant.headingRad = ((headingRad % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  participant.speedMps = targetSpeed;

  return {
    latLon: nextLatLon,
    speedMps: actualSpeedMps,
    headingDeg: actualBearingDeg,
  };
}

function buildPosition(
  participationId: string,
  latLon: LatLon,
  horizontalAccuracyM: number,
  deviceTime: string,
  receivedAt: string,
  speedMps: number,
  headingDeg: number,
  batteryPct: number,
  lowAccuracy: boolean,
): ParticipantPosition {
  return {
    participationId,
    lat: latLon.lat,
    lon: latLon.lon,
    horizontalAccuracyM,
    deviceTime,
    receivedAt,
    speedMps,
    headingDeg,
    batteryPct,
    lowAccuracy,
    sourceType: 'simulator',
  };
}

/**
 * Generate a deterministic, contract-valid Sprint 1 MockFixture (ICD-002).
 * Does not generate a `coverage` snapshot or `coverage.updated.v1` messages (see OQ-008).
 */
export function generateFixture(
  partialOptions: Partial<FixtureOptions> = {},
  mode: ValidationMode = {},
): MockFixture {
  const options = validateOptions(
    {
      count: partialOptions.count ?? DEFAULT_OPTIONS.count,
      durationMin: partialOptions.durationMin ?? DEFAULT_OPTIONS.durationMin,
      seed: partialOptions.seed ?? DEFAULT_OPTIONS.seed,
      center: partialOptions.center
        ? { lat: partialOptions.center.lat, lon: partialOptions.center.lon }
        : { ...DEFAULT_OPTIONS.center },
      radiusM: partialOptions.radiusM ?? DEFAULT_OPTIONS.radiusM,
      startTime: partialOptions.startTime ?? DEFAULT_OPTIONS.startTime,
    },
    mode,
  );

  const rng = createRng(options.seed);
  const startMs = parseStrictTimeMs(options.startTime);
  const durationMs = options.durationMin * 60 * 1000;
  const center: LatLon = {
    lat: roundFixed(options.center.lat, 6),
    lon: roundFixed(options.center.lon, 6),
  };
  const safeRadiusM = options.radiusM * CIRCLE_SAFE_RADIUS_RATIO;

  const incidentId = rng.uuid();
  const incident: IncidentSummary = {
    incidentId,
    name: 'Exercise Negev 1',
    mode: 'exercise',
    state: 'open',
    primaryReferencePoint: center,
    searchArea: buildCirclePolygon(center, options.radiusM),
    searchAreaShape: {
      type: 'circle',
      radiusM: options.radiusM,
    },
    version: 1,
  };

  // Distinct indices for the participant going silent and the participant without an initial position.
  const silentIndex = options.count >= 3 ? 1 : 0;
  const noInitialPosIndex = options.count - 1;

  const participants: SimulatedParticipant[] = [];
  const operationsParticipants: ParticipantSummary[] = [];
  const telemetryParticipants: TelemetrySnapshotItem[] = [];

  for (let i = 0; i < options.count; i++) {
    const participationId = rng.uuid();
    const displayName = `Sim-${String(i + 1).padStart(2, '0')}`;

    const initialRadius = options.radiusM * 0.85 * Math.sqrt(rng.next());
    const initialAngle = rng.float(0, 2 * Math.PI);
    const x = initialRadius * Math.cos(initialAngle);
    const y = initialRadius * Math.sin(initialAngle);
    const latLon = localToRoundedLatLon(center, x, y);
    const headingRad = rng.float(0, 2 * Math.PI);
    const speedMps = rng.float(0.95, 1.45);
    const initialBatteryPct = roundFixed(rng.float(72, 98), 1);
    const batteryDrainPerHour = rng.float(4.5, 7.5);
    const phaseMs = rng.int(100, UPLOAD_INTERVAL_MS - 100);

    const participant: SimulatedParticipant = {
      index: i,
      participationId,
      displayName,
      x,
      y,
      latLon,
      headingRad,
      speedMps,
      initialBatteryPct,
      batteryDrainPerHour,
      phaseMs,
      isSilent: i === silentIndex,
      hasInitialPosition: i !== noInitialPosIndex,
      lastDeviceOffsetMs: undefined,
      lastReceivedOffsetMs: undefined,
    };
    participants.push(participant);

    operationsParticipants.push({
      participationId,
      displayName,
      state: 'scanning',
      trustLevel: 'trained',
      isSimulated: true,
      version: 1,
    });

    if (!participant.hasInitialPosition) {
      // ICD-002 §4.1: no `position` and no `lastDataReceivedAt` until first data is received.
      telemetryParticipants.push({
        participationId,
        commStatus: 'ok',
      });
    } else {
      const networkDelayMs = rng.int(150, 750);
      const deviceOffsetMs = -rng.int(networkDelayMs, 4_000);
      const receivedOffsetMs = deviceOffsetMs + networkDelayMs;
      const deviceTime = formatStrictTime(startMs + deviceOffsetMs);
      const receivedAt = formatStrictTime(startMs + receivedOffsetMs);
      const { horizontalAccuracyM, lowAccuracy } = sampleAccuracy(rng, false);

      participant.lastDeviceOffsetMs = deviceOffsetMs;
      participant.lastReceivedOffsetMs = receivedOffsetMs;

      telemetryParticipants.push({
        participationId,
        commStatus: 'ok',
        lastDataReceivedAt: receivedAt,
        position: buildPosition(
          participationId,
          latLon,
          horizontalAccuracyM,
          deviceTime,
          receivedAt,
          roundFixed(speedMps, 2),
          normalizeHeadingDeg((headingRad * 180) / Math.PI),
          initialBatteryPct,
          lowAccuracy,
        ),
      });
    }
  }

  // Silence cutoff: 90 s into normal 30-60 min demos (scaled down for short library samples).
  const silenceCutoffOffsetMs = Math.min(90_000, Math.floor(durationMs * 0.25));
  // Late-reporting participant sends its first position ~12-17 s into the run.
  const lateFirstReportBaseMs = Math.min(12_000, Math.floor(durationMs * 0.1));

  // Gateway batches at most one `participant.positions.v1` per 500 ms window (ICD-002 §5.1).
  // Map: windowEndOffsetMs -> (participantIndex -> latest ParticipantPosition in that window).
  const positionBatches = new Map<number, Map<number, ParticipantPosition>>();
  const commStatusEvents: ScheduledCommStatus[] = [];

  for (const participant of participants) {
    let deviceOffsetMs: number;
    let isFirstPositionForLateParticipant = false;

    if (!participant.hasInitialPosition) {
      deviceOffsetMs = lateFirstReportBaseMs + participant.phaseMs;
      isFirstPositionForLateParticipant = true;
    } else {
      deviceOffsetMs = (participant.lastDeviceOffsetMs ?? 0) + UPLOAD_INTERVAL_MS;
    }

    while (deviceOffsetMs <= durationMs) {
      const networkDelayMs = rng.int(150, 850);
      const receivedOffsetMs = deviceOffsetMs + networkDelayMs;

      if (participant.isSilent && receivedOffsetMs > silenceCutoffOffsetMs) {
        break;
      }

      const windowEndOffsetMs =
        Math.max(1, Math.ceil(receivedOffsetMs / GATEWAY_BATCH_WINDOW_MS)) *
        GATEWAY_BATCH_WINDOW_MS;
      if (windowEndOffsetMs > durationMs) {
        break;
      }

      let latLon: LatLon;
      let speedMps: number;
      let headingDeg: number;

      if (isFirstPositionForLateParticipant) {
        latLon = participant.latLon;
        speedMps = roundFixed(participant.speedMps, 2);
        headingDeg = normalizeHeadingDeg((participant.headingRad * 180) / Math.PI);
        isFirstPositionForLateParticipant = false;
      } else {
        const dtSec = (deviceOffsetMs - (participant.lastDeviceOffsetMs ?? 0)) / 1000;
        const stepped = stepRandomWalk(participant, dtSec, center, safeRadiusM, rng);
        latLon = stepped.latLon;
        speedMps = stepped.speedMps;
        headingDeg = stepped.headingDeg;
      }

      const batteryPct = roundFixed(
        Math.max(
          15,
          participant.initialBatteryPct -
            (participant.batteryDrainPerHour * Math.max(0, deviceOffsetMs)) / 3_600_000,
        ),
        1,
      );
      const { horizontalAccuracyM, lowAccuracy } = sampleAccuracy(rng, true);
      const deviceTime = formatStrictTime(startMs + deviceOffsetMs);
      const receivedAt = formatStrictTime(startMs + receivedOffsetMs);

      const position = buildPosition(
        participant.participationId,
        latLon,
        horizontalAccuracyM,
        deviceTime,
        receivedAt,
        speedMps,
        headingDeg,
        batteryPct,
        lowAccuracy,
      );

      let batch = positionBatches.get(windowEndOffsetMs);
      if (!batch) {
        batch = new Map<number, ParticipantPosition>();
        positionBatches.set(windowEndOffsetMs, batch);
      }
      const existing = batch.get(participant.index);
      if (!existing || existing.deviceTime <= position.deviceTime) {
        batch.set(participant.index, position);
      }

      participant.lastDeviceOffsetMs = deviceOffsetMs;
      participant.lastReceivedOffsetMs = receivedOffsetMs;
      deviceOffsetMs += UPLOAD_INTERVAL_MS;
    }

    if (participant.isSilent && participant.lastReceivedOffsetMs !== undefined) {
      const lastDataReceivedAt = formatStrictTime(startMs + participant.lastReceivedOffsetMs);
      const noCommsOffsetMs = participant.lastReceivedOffsetMs + T1_NO_COMMS_MS;
      const lostContactOffsetMs = participant.lastReceivedOffsetMs + T2_LOST_CONTACT_MS;

      if (noCommsOffsetMs <= durationMs) {
        commStatusEvents.push({
          offsetMs: noCommsOffsetMs,
          participationId: participant.participationId,
          commStatus: 'no-comms',
          lastDataReceivedAt,
        });
      }
      if (lostContactOffsetMs <= durationMs) {
        commStatusEvents.push({
          offsetMs: lostContactOffsetMs,
          participationId: participant.participationId,
          commStatus: 'lost-contact',
          lastDataReceivedAt,
        });
      }
    }
  }

  type PendingEvent =
    | {
        kind: 'positions';
        offsetMs: number;
        items: [ParticipantPosition, ...ParticipantPosition[]];
      }
    | { kind: 'comm-status'; event: ScheduledCommStatus };

  const pending: PendingEvent[] = [];

  for (const [offsetMs, batch] of positionBatches.entries()) {
    const orderedItems = [...batch.entries()].sort(([a], [b]) => a - b).map(([, pos]) => pos);
    const first = orderedItems[0];
    if (first) {
      pending.push({
        kind: 'positions',
        offsetMs,
        items: orderedItems as [ParticipantPosition, ...ParticipantPosition[]],
      });
    }
  }

  for (const event of commStatusEvents) {
    pending.push({ kind: 'comm-status', event });
  }

  pending.sort((a, b) => {
    const aOffset = a.kind === 'positions' ? a.offsetMs : a.event.offsetMs;
    const bOffset = b.kind === 'positions' ? b.offsetMs : b.event.offsetMs;
    if (aOffset !== bOffset) return aOffset - bOffset;
    const aKindRank = a.kind === 'positions' ? 0 : 1;
    const bKindRank = b.kind === 'positions' ? 0 : 1;
    if (aKindRank !== bKindRank) return aKindRank - bKindRank;
    if (a.kind === 'comm-status' && b.kind === 'comm-status') {
      if (a.event.participationId < b.event.participationId) return -1;
      if (a.event.participationId > b.event.participationId) return 1;
    }
    return 0;
  });

  let telemetrySeq = SNAPSHOT_AS_OF_SEQ;
  const messages: FixtureMessage[] = [];

  for (const item of pending) {
    if (item.kind === 'positions') {
      telemetrySeq += 1;
      const message: LiveMessagePositions = {
        type: 'participant.positions.v1',
        incidentId,
        stream: 'telemetry',
        seq: telemetrySeq,
        time: formatStrictTime(startMs + item.offsetMs),
        data: {
          items: item.items,
        },
      };
      messages.push({
        offsetMs: item.offsetMs,
        message: message as AnyLiveMessage,
      });
    } else {
      telemetrySeq += 1;
      const message: LiveMessageCommStatus = {
        type: 'participant.comm-status.v1',
        incidentId,
        stream: 'telemetry',
        seq: telemetrySeq,
        time: formatStrictTime(startMs + item.event.offsetMs),
        data: {
          participationId: item.event.participationId,
          commStatus: item.event.commStatus,
          lastDataReceivedAt: item.event.lastDataReceivedAt,
        },
      };
      messages.push({
        offsetMs: item.event.offsetMs,
        message: message as AnyLiveMessage,
      });
    }
  }

  return {
    fixtureVersion: '1',
    incidentId,
    snapshots: {
      telemetry: {
        asOfSeq: SNAPSHOT_AS_OF_SEQ,
        participants: telemetryParticipants,
      },
      operations: {
        asOfSeq: SNAPSHOT_AS_OF_SEQ,
        incident,
        participants: operationsParticipants,
      },
    },
    messages,
  };
}

/** Deterministic JSON serialization with stable formatting and trailing newline. */
export function serializeFixture(fixture: MockFixture): string {
  return `${JSON.stringify(fixture, null, 2)}\n`;
}
