import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatIssues,
  validateFixture,
  type GeoJsonPolygon,
  type LiveMessageCommStatus,
  type LiveMessagePositions,
  type MockFixture,
  type ParticipantPosition,
} from '@sar/contracts';
import {
  CIRCLE_VERTEX_COUNT,
  GATEWAY_BATCH_WINDOW_MS,
  LOW_ACCURACY_THRESHOLD_M,
  REJECTION_ACCURACY_M,
  STRICT_TIME_PATTERN,
  T1_NO_COMMS_MS,
  T2_LOST_CONTACT_MS,
  WALK_SPEED_MAX_MPS,
  WALK_SPEED_MIN_MPS,
  generateFixture,
  haversineDistanceM,
  initialBearingDeg,
  serializeFixture,
  type FixtureOptions,
} from '../index.js';

function assertValidFixture(fixture: MockFixture, label: string): void {
  const result = validateFixture(fixture);
  assert.ok(
    result.ok,
    `${label} failed validateFixture:\n${result.ok ? '' : formatIssues(result.issues)}`,
  );
}

function collectAllPositions(fixture: MockFixture): ParticipantPosition[] {
  const positions: ParticipantPosition[] = [];
  for (const item of fixture.snapshots.telemetry.participants) {
    if (item.position) positions.push(item.position);
  }
  for (const entry of fixture.messages) {
    if (entry.message.type === 'participant.positions.v1') {
      positions.push(...entry.message.data.items);
    }
  }
  return positions;
}

function angularDiffDeg(a: number, b: number): number {
  const diff = Math.abs(((a - b + 540) % 360) - 180);
  return diff;
}

test('AC1: same seed produces byte-identical output and different seed produces different output', () => {
  const opts: Partial<FixtureOptions> = {
    count: 30,
    durationMin: 30,
    seed: 'determinism-check-1',
  };
  const first = serializeFixture(generateFixture(opts));
  const second = serializeFixture(generateFixture(opts));
  assert.equal(first, second, 'Identical options and seed must produce byte-identical JSON');

  const different = serializeFixture(generateFixture({ ...opts, seed: 'determinism-check-2' }));
  assert.notEqual(first, different, 'Different seed must produce different output');

  const parsedFirst = JSON.parse(first) as MockFixture;
  const parsedDifferent = JSON.parse(different) as MockFixture;
  assert.notEqual(parsedFirst.incidentId, parsedDifferent.incidentId);
});

test('AC2: fixtures with multiple option sets (min/max count & duration, seeds, centers, radii) pass validateFixture', () => {
  const cases: { label: string; options: Partial<FixtureOptions> }[] = [
    {
      label: 'default options (40 participants, 30 min, Negev)',
      options: {},
    },
    {
      label: 'minimum bounds (30 participants, 30 min)',
      options: { count: 30, durationMin: 30, seed: 'min-bounds' },
    },
    {
      label: 'maximum bounds (50 participants, 60 min)',
      options: { count: 50, durationMin: 60, seed: 'max-bounds' },
    },
    {
      label: 'Galilee center with 1200 m radius and custom start time',
      options: {
        count: 35,
        durationMin: 40,
        seed: 'galilee-42',
        center: { lat: 32.97, lon: 35.49 },
        radiusM: 1200,
        startTime: '2026-12-01T06:30:00.250Z',
      },
    },
    {
      label: 'Arava center with 250 m radius',
      options: {
        count: 45,
        durationMin: 45,
        seed: 'arava-99',
        center: { lat: 30.35, lon: 35.15 },
        radiusM: 250,
      },
    },
  ];

  for (const testCase of cases) {
    const fixture = generateFixture(testCase.options);
    assertValidFixture(fixture, testCase.label);
    assert.equal(
      fixture.snapshots.coverage,
      undefined,
      'coverage snapshot must be omitted (OQ-008)',
    );
    const coverageMessages = fixture.messages.filter(
      (m) =>
        m.message.stream === 'coverage' || (m.message.type as string) === 'coverage.updated.v1',
    );
    assert.equal(coverageMessages.length, 0, 'coverage live messages must not be emitted');
  }
});

test('AC4: incident is exercise mode with searchAreaShape.radiusM and 64-vertex searchArea Polygon centered on primaryReferencePoint', () => {
  const center = { lat: 31.01, lon: 34.95 };
  const radiusM = 750;
  const fixture = generateFixture({
    count: 30,
    durationMin: 30,
    seed: 'circle-check',
    center,
    radiusM,
  });
  assertValidFixture(fixture, 'circle-check');

  const incident = fixture.snapshots.operations.incident;
  assert.equal(incident.mode, 'exercise');
  assert.equal(incident.incidentId, fixture.incidentId);
  assert.deepEqual(incident.primaryReferencePoint, center);
  assert.deepEqual(incident.searchAreaShape, { type: 'circle', radiusM });

  assert.equal(incident.searchArea.type, 'Polygon');
  const polygon = incident.searchArea as GeoJsonPolygon;
  assert.equal(polygon.coordinates.length, 1);
  const ring = polygon.coordinates[0];
  assert.equal(
    ring.length,
    CIRCLE_VERTEX_COUNT + 1,
    'ring must have 64 vertices + 1 closing position',
  );

  const first = ring[0];
  const last = ring[ring.length - 1];
  assert.deepEqual(last, first, 'polygon ring must be closed');

  const distinct = new Set(ring.slice(0, CIRCLE_VERTEX_COUNT).map(([lon, lat]) => `${lon},${lat}`));
  assert.equal(distinct.size, CIRCLE_VERTEX_COUNT, 'first 64 vertices must be distinct');

  // Signed shoelace area > 0 confirms counter-clockwise exterior ring (RFC 7946).
  let signedArea2 = 0;
  for (let i = 0; i < CIRCLE_VERTEX_COUNT; i++) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[i + 1]!;
    signedArea2 += x1 * y2 - x2 * y1;
  }
  assert.ok(
    signedArea2 > 0,
    `expected counter-clockwise exterior ring, got signedArea2=${signedArea2}`,
  );

  // Every vertex lies at radiusM from primaryReferencePoint (within rounding error < 1 m).
  for (let i = 0; i < CIRCLE_VERTEX_COUNT; i++) {
    const [lon, lat] = ring[i]!;
    const dist = haversineDistanceM(center, { lat, lon });
    assert.ok(
      Math.abs(dist - radiusM) < 1.0,
      `vertex ${i} distance ${dist.toFixed(3)} m differs from radiusM ${radiusM} m`,
    );
  }
});

test('AC4: telemetry snapshot has at least one participant without position whose first position arrives later via live message', () => {
  const fixture = generateFixture({ count: 30, durationMin: 30, seed: 'no-initial-pos' });
  const opsIds = new Set(fixture.snapshots.operations.participants.map((p) => p.participationId));
  const telItems = fixture.snapshots.telemetry.participants;

  assert.equal(opsIds.size, 30);
  assert.equal(telItems.length, 30);
  for (const item of telItems) {
    assert.ok(opsIds.has(item.participationId));
  }

  const withoutPosition = telItems.filter((item) => item.position === undefined);
  assert.ok(withoutPosition.length >= 1, 'at least one participant must lack initial position');

  for (const item of withoutPosition) {
    assert.equal(
      item.lastDataReceivedAt,
      undefined,
      'participant without initial position must also omit lastDataReceivedAt',
    );
    const laterPositions = fixture.messages.filter(
      (entry) =>
        entry.message.type === 'participant.positions.v1' &&
        entry.message.data.items.some((pos) => pos.participationId === item.participationId),
    );
    assert.ok(
      laterPositions.length >= 1,
      `participant ${item.participationId} must receive positions later via participant.positions.v1`,
    );
  }
});

test('all positions stay inside the circle and walking speeds and headings are consistent', () => {
  const center = { lat: 31.01, lon: 34.95 };
  const radiusM = 500;
  const fixture = generateFixture({
    count: 35,
    durationMin: 30,
    seed: 'physics-check',
    center,
    radiusM,
  });

  const tracks = new Map<string, ParticipantPosition[]>();
  for (const item of fixture.snapshots.telemetry.participants) {
    if (item.position) {
      tracks.set(item.participationId, [item.position]);
    }
  }
  for (const entry of fixture.messages) {
    if (entry.message.type === 'participant.positions.v1') {
      for (const pos of entry.message.data.items) {
        const list = tracks.get(pos.participationId) ?? [];
        list.push(pos);
        tracks.set(pos.participationId, list);
      }
    }
  }

  assert.equal(tracks.size, 35, 'every participant must have positions during the scenario');

  for (const [participationId, positions] of tracks.entries()) {
    assert.ok(
      positions.length >= 2,
      `participant ${participationId} should have multiple positions`,
    );
    for (let i = 0; i < positions.length; i++) {
      const pos = positions[i]!;
      const distFromCenter = haversineDistanceM(center, { lat: pos.lat, lon: pos.lon });
      assert.ok(
        distFromCenter < radiusM,
        `position #${i} for ${participationId} is outside circle: ${distFromCenter.toFixed(2)} m >= ${radiusM} m`,
      );
      assert.ok(pos.speedMps !== undefined && pos.headingDeg !== undefined);
      assert.ok(
        pos.speedMps >= WALK_SPEED_MIN_MPS && pos.speedMps <= WALK_SPEED_MAX_MPS,
        `reported speedMps ${pos.speedMps} outside [${WALK_SPEED_MIN_MPS}, ${WALK_SPEED_MAX_MPS}]`,
      );
      assert.ok(pos.headingDeg >= 0 && pos.headingDeg <= 360);
      assert.equal(pos.sourceType, 'simulator');

      if (i > 0) {
        const prev = positions[i - 1]!;
        const dtSec = (Date.parse(pos.deviceTime) - Date.parse(prev.deviceTime)) / 1000;
        assert.ok(dtSec > 0, 'deviceTime must strictly increase per participant');
        const movedM = haversineDistanceM(
          { lat: prev.lat, lon: prev.lon },
          { lat: pos.lat, lon: pos.lon },
        );
        const impliedSpeed = movedM / dtSec;
        assert.ok(
          impliedSpeed >= WALK_SPEED_MIN_MPS && impliedSpeed <= WALK_SPEED_MAX_MPS,
          `implied walking speed ${impliedSpeed.toFixed(3)} m/s outside [${WALK_SPEED_MIN_MPS}, ${WALK_SPEED_MAX_MPS}]`,
        );
        assert.ok(
          Math.abs(impliedSpeed - pos.speedMps) < 0.05,
          `reported speed ${pos.speedMps} diverges from implied speed ${impliedSpeed.toFixed(3)}`,
        );
        const impliedBearing = initialBearingDeg(
          { lat: prev.lat, lon: prev.lon },
          { lat: pos.lat, lon: pos.lon },
        );
        assert.ok(
          angularDiffDeg(impliedBearing, pos.headingDeg) < 1.0,
          `reported heading ${pos.headingDeg} diverges from implied bearing ${impliedBearing.toFixed(1)}`,
        );
        assert.ok(
          (pos.batteryPct ?? 0) <= (prev.batteryPct ?? 100),
          'batteryPct must be monotonically non-increasing',
        );
      }
    }
  }
});

test('sequencing, play order, 500 ms batching, strict Time, accuracy, and lowAccuracy thresholds', () => {
  const fixture = generateFixture({ count: 40, durationMin: 30, seed: 'seq-and-batch' });

  let prevOffsetMs = -1;
  const nextExpectedSeq = new Map<string, number>([
    ['telemetry', fixture.snapshots.telemetry.asOfSeq + 1],
    ['operations', fixture.snapshots.operations.asOfSeq + 1],
  ]);
  const seenPositionBuckets = new Set<number>();

  for (const entry of fixture.messages) {
    assert.ok(Number.isInteger(entry.offsetMs) && entry.offsetMs >= 0);
    assert.ok(
      entry.offsetMs >= prevOffsetMs,
      `offsetMs must be non-decreasing (${entry.offsetMs} < ${prevOffsetMs})`,
    );
    prevOffsetMs = entry.offsetMs;

    const msg = entry.message;
    assert.equal(msg.incidentId, fixture.incidentId);
    assert.match(msg.time, STRICT_TIME_PATTERN);

    if (msg.stream === 'control') {
      assert.equal(msg.seq, undefined, 'control messages must not have seq');
    } else {
      const expected = nextExpectedSeq.get(msg.stream);
      assert.notEqual(expected, undefined, `unexpected stream ${msg.stream}`);
      assert.equal(msg.seq, expected, `non-contiguous seq on stream ${msg.stream}`);
      nextExpectedSeq.set(msg.stream, expected! + 1);
    }

    if (msg.type === 'participant.positions.v1') {
      const posMsg = msg as LiveMessagePositions;
      assert.equal(posMsg.stream, 'telemetry');
      assert.ok(posMsg.data.items.length >= 1);
      const bucket = Math.floor(entry.offsetMs / GATEWAY_BATCH_WINDOW_MS);
      assert.ok(
        !seenPositionBuckets.has(bucket),
        `at most one participant.positions.v1 per 500 ms window (duplicate bucket ${bucket})`,
      );
      seenPositionBuckets.add(bucket);
    }
  }

  const allPositions = collectAllPositions(fixture);
  let lowAccuracyCount = 0;
  for (const pos of allPositions) {
    assert.match(pos.deviceTime, STRICT_TIME_PATTERN);
    assert.match(pos.receivedAt, STRICT_TIME_PATTERN);
    assert.ok(
      Date.parse(pos.receivedAt) > Date.parse(pos.deviceTime),
      'receivedAt must be strictly after deviceTime',
    );
    assert.ok(
      pos.horizontalAccuracyM > 0 && pos.horizontalAccuracyM <= REJECTION_ACCURACY_M,
      `horizontalAccuracyM ${pos.horizontalAccuracyM} outside (0, ${REJECTION_ACCURACY_M}]`,
    );
    assert.equal(
      pos.lowAccuracy,
      pos.horizontalAccuracyM > LOW_ACCURACY_THRESHOLD_M,
      'lowAccuracy must match horizontalAccuracyM > 20 m (NFR-402)',
    );
    if (pos.lowAccuracy) lowAccuracyCount++;
  }
  assert.ok(
    lowAccuracyCount > 0,
    'fixture should include occasional lowAccuracy (> 20 m) positions',
  );
});

test('silent participant stops sending and transitions to no-comms at T1 and lost-contact at T2', () => {
  const fixture = generateFixture({ count: 30, durationMin: 30, seed: 'silent-check' });

  const commMsgs = fixture.messages.filter(
    (entry): entry is { offsetMs: number; message: LiveMessageCommStatus } =>
      entry.message.type === 'participant.comm-status.v1',
  );

  assert.equal(
    commMsgs.length,
    2,
    'expected exactly two comm-status transitions (no-comms, lost-contact)',
  );
  const [noCommsEntry, lostContactEntry] = commMsgs as [
    { offsetMs: number; message: LiveMessageCommStatus },
    { offsetMs: number; message: LiveMessageCommStatus },
  ];

  const silentId = noCommsEntry.message.data.participationId;
  assert.equal(lostContactEntry.message.data.participationId, silentId);
  assert.equal(noCommsEntry.message.data.commStatus, 'no-comms');
  assert.equal(lostContactEntry.message.data.commStatus, 'lost-contact');

  // Find all positions sent by the silent participant (snapshot + live).
  const silentPositions: { offsetMs: number; pos: ParticipantPosition }[] = [];
  const snapItem = fixture.snapshots.telemetry.participants.find(
    (p) => p.participationId === silentId,
  );
  assert.ok(snapItem?.position, 'silent participant starts with a snapshot position');
  silentPositions.push({ offsetMs: 0, pos: snapItem.position });

  for (const entry of fixture.messages) {
    if (entry.message.type === 'participant.positions.v1') {
      for (const pos of entry.message.data.items) {
        if (pos.participationId === silentId) {
          silentPositions.push({ offsetMs: entry.offsetMs, pos });
        }
      }
    }
  }

  assert.ok(
    silentPositions.length >= 2,
    'silent participant should send live positions before going silent',
  );
  const lastSent = silentPositions[silentPositions.length - 1]!;
  const lastDataReceivedAt = lastSent.pos.receivedAt;

  // No positions after no-comms offset.
  assert.ok(
    lastSent.offsetMs < noCommsEntry.offsetMs,
    'silent participant must stop sending before no-comms transition',
  );
  assert.equal(noCommsEntry.message.data.lastDataReceivedAt, lastDataReceivedAt);
  assert.equal(lostContactEntry.message.data.lastDataReceivedAt, lastDataReceivedAt);

  const lastDataMs = Date.parse(lastDataReceivedAt);
  const noCommsMs = Date.parse(noCommsEntry.message.time);
  const lostContactMs = Date.parse(lostContactEntry.message.time);

  assert.equal(
    noCommsMs - lastDataMs,
    T1_NO_COMMS_MS,
    `no-comms must fire at T1 = ${T1_NO_COMMS_MS} ms after lastDataReceivedAt`,
  );
  assert.equal(
    lostContactMs - lastDataMs,
    T2_LOST_CONTACT_MS,
    `lost-contact must fire at T2 = ${T2_LOST_CONTACT_MS} ms after lastDataReceivedAt`,
  );
});

test('all operations participants are simulated, scanning, and trained', () => {
  const fixture = generateFixture({ count: 32, durationMin: 30, seed: 'participants-meta' });
  const ops = fixture.snapshots.operations.participants;
  assert.equal(ops.length, 32);
  for (let i = 0; i < ops.length; i++) {
    const p = ops[i]!;
    assert.equal(p.displayName, `Sim-${String(i + 1).padStart(2, '0')}`);
    assert.equal(p.isSimulated, true);
    assert.equal(p.state, 'scanning');
    assert.equal(p.trustLevel, 'trained');
  }
});

test('S3-12 AC1 & AC2 & AC3: --with-coverage emits deterministic coverage snapshot, coverage.updated.v1, and coverage.gaps.v1, while omitting the flag keeps output byte-identical', () => {
  const baseOpts: Partial<FixtureOptions> = {
    count: 30,
    durationMin: 30,
    seed: 's3-12-coverage-seed',
    center: { lat: 31.01, lon: 34.95 },
    radiusM: 500,
    startTime: '2026-11-25T08:00:00.000Z',
  };

  // AC3: Without the flag (or withCoverage: false), output is byte-identical.
  const withoutFlagJson = serializeFixture(generateFixture(baseOpts));
  const explicitFalseJson = serializeFixture(generateFixture({ ...baseOpts, withCoverage: false }));
  assert.equal(
    withoutFlagJson,
    explicitFalseJson,
    'withCoverage: false must be byte-identical to omitting the flag',
  );

  // AC1: With coverage enabled, same seed produces byte-identical output.
  const withCovA = generateFixture({ ...baseOpts, withCoverage: true });
  const withCovB = generateFixture({ ...baseOpts, withCoverage: true });
  const withCovJsonA = serializeFixture(withCovA);
  const withCovJsonB = serializeFixture(withCovB);
  assert.equal(
    withCovJsonA,
    withCovJsonB,
    'Same seed with --with-coverage must produce byte-identical fixture',
  );

  const withCovDifferentSeed = serializeFixture(
    generateFixture({ ...baseOpts, seed: 's3-12-other-seed', withCoverage: true }),
  );
  assert.notEqual(withCovJsonA, withCovDifferentSeed);

  // AC3: Telemetry and operations snapshots and all non-coverage messages are identical to the non-coverage run.
  const parsedWithout = JSON.parse(withoutFlagJson) as MockFixture;
  assert.equal(parsedWithout.snapshots.coverage, undefined);
  assert.deepEqual(withCovA.snapshots.telemetry, parsedWithout.snapshots.telemetry);
  assert.deepEqual(withCovA.snapshots.operations, parsedWithout.snapshots.operations);
  const nonCoverageMessages = withCovA.messages.filter((m) => m.message.stream !== 'coverage');
  assert.deepEqual(
    nonCoverageMessages,
    parsedWithout.messages,
    'Enabling --with-coverage must not alter telemetry or operations messages',
  );

  // AC2: Output passes validateFixture against c2.schema.json.
  assertValidFixture(withCovA, 'with-coverage-30m');

  // Verify coverage snapshot and live coverage.updated.v1 / coverage.gaps.v1 messages.
  const covSnap = withCovA.snapshots.coverage;
  assert.ok(covSnap, 'coverage snapshot must be present when withCoverage is true');
  assert.equal(covSnap.asOfSeq, 1);
  assert.ok(covSnap.items.length > 0, 'coverage snapshot must have initial buffered items');
  assert.equal(covSnap.stats.isEstimate, true);
  assert.ok(covSnap.gaps, 'coverage snapshot must include initial gaps');
  assert.equal(covSnap.gaps.isEstimate, true);

  const covUpdates = withCovA.messages.filter((m) => m.message.type === 'coverage.updated.v1');
  const covGaps = withCovA.messages.filter((m) => m.message.type === 'coverage.gaps.v1');
  assert.ok(covUpdates.length > 0, 'must emit coverage.updated.v1 messages');
  assert.ok(covGaps.length > 0, 'must emit coverage.gaps.v1 messages');

  // Check contiguous coverage stream seq starting at asOfSeq + 1.
  let expectedCovSeq = covSnap.asOfSeq + 1;
  for (const entry of withCovA.messages) {
    if (entry.message.stream === 'coverage') {
      assert.equal(entry.message.seq, expectedCovSeq);
      expectedCovSeq += 1;
    }
  }

  // Coverage percentage grows over the run and includes low-accuracy share.
  const firstUpdate = covUpdates[0]!.message;
  const lastUpdate = covUpdates[covUpdates.length - 1]!.message;
  if (firstUpdate.type === 'coverage.updated.v1' && lastUpdate.type === 'coverage.updated.v1') {
    assert.ok(
      lastUpdate.data.stats.searchArea.coveredPct > firstUpdate.data.stats.searchArea.coveredPct,
      'coveredPct should increase as tracks sweep the area',
    );
    assert.ok(
      lastUpdate.data.stats.searchArea.lowAccuracySharePct > 0,
      'lowAccuracySharePct should reflect low-accuracy reports',
    );
  }
});

test('S3-12: 2-hour long-run option (120 minutes) with 50 searchers produces a valid coverage fixture', () => {
  const fixture = generateFixture({
    count: 50,
    seed: 'long-run-perf',
    longRun: true,
  });
  assertValidFixture(fixture, 'long-run-50-searchers-120m');
  assert.ok(fixture.snapshots.coverage, 'longRun must enable coverage snapshot');

  const lastEntry = fixture.messages[fixture.messages.length - 1];
  assert.ok(
    lastEntry && lastEntry.offsetMs > 60 * 60 * 1000,
    'longRun must span beyond 60 minutes (up to 120 minutes)',
  );
  assert.ok(lastEntry.offsetMs <= 120 * 60 * 1000);
});
