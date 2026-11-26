#!/usr/bin/env node
// Service-level check of the Sprint 3 demo (docs/backlog/sprint-03.md section 4, steps 1 and 4 to 7; S3-16 AC 1): every script command
// succeeds, and the coverage snapshot, the raw tracks, and the hub messages show the expected effect. The C2 view of the demo is S3-19.
// Needs the stack of `docker compose --profile services up` (4 to 5 minutes: fixed waits of about 140 s plus the outage; VERIFY_* variables change the size and the outage).
import assert from 'node:assert/strict';
import {
  changeCoverageSettings,
  connectHub,
  coverageSnapshot,
  degradeAccuracy,
  getRun,
  jump,
  openIncident,
  pauseSearcher,
  resumeSearcher,
  sleep,
  speedBurst,
  startRun,
  stopRun,
  tracks,
  waitFor,
} from './client.mjs';

const count = Number(process.env.VERIFY_SEARCHERS ?? 6);
const outageSec = Number(process.env.VERIFY_OUTAGE_SEC ?? 45);
const log = (message) => console.log(`[verify] ${message}`);
const at = (iso) => new Date(iso).getTime();

/** Ray casting: is the position inside the GeoJSON Polygon or MultiPolygon (coordinates are [lon, lat])? */
function covers(geometry, lat, lon) {
  const inRing = (ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)
        inside = !inside;
    }
    return inside;
  };
  const inPolygon = (rings) => inRing(rings[0]) && !rings.slice(1).some(inRing);
  return geometry.type === 'Polygon'
    ? inPolygon(geometry.coordinates)
    : geometry.coordinates.some(inPolygon);
}
const coveredBy = (items, point) =>
  items.some((item) => covers(item.geometry, point.lat, point.lon));

const incident = await openIncident('Coverage demo check', 31.7683, 35.2137, { sweepWidthM: 20 });
const incidentId = incident.incidentId;
log(`step 1: incident ${incidentId} opened with sweep width 20 m`);

const hub = { updated: [], gaps: 0, commStatus: [], resync: 0, seqs: [] };
const { connection } = await connectHub(incidentId, (message) => {
  if (message.type === 'coverage.updated.v1') hub.updated.push(message);
  if (message.type === 'coverage.gaps.v1') hub.gaps += 1;
  if (message.type === 'coverage.updated.v1' || message.type === 'coverage.gaps.v1')
    hub.seqs.push(message.seq);
  if (message.type === 'participant.comm-status.v1') hub.commStatus.push(message.data);
  if (message.type === 'stream.resync-required.v1') hub.resync += 1;
});

let runId;
let failure;
const itemsOf = async (participationId) =>
  (await coverageSnapshot(incidentId)).items.filter((i) => i.participationId === participationId);
const trackOf = async (participationId) =>
  (await tracks(incidentId, [participationId])).tracks[0]?.points ?? [];

try {
  const run = await startRun({
    incidentId,
    count,
    seed: 1,
    model: 'lane-sweep',
    laneSpacingM: 20,
    area: { lat: 31.7683, lon: 35.2137, radiusM: 400 },
    samplingIntervalSec: 0.5,
    uploadIntervalSec: 1,
  });
  runId = run.runId;
  const [s1, s2, s3, s4] = run.searchers.map((s) => s.participationId);
  log(`step 1: lane-sweep run of ${count} searchers started`);

  // Step 2 (service level): the coverage grows, and the gaps are published.
  const first = await waitFor(
    'the first coverage',
    async () => {
      const snapshot = await coverageSnapshot(incidentId).catch(() => undefined);
      return snapshot?.stats.searchArea.coveredPct > 0 ? snapshot : undefined;
    },
    30_000,
  );
  assert.ok(first.stats.isEstimate, 'coverage is an estimate (FR-610)');
  const grown = await waitFor(
    'the coverage to grow',
    async () => {
      const snapshot = await coverageSnapshot(incidentId);
      return snapshot.stats.searchArea.coveredPct > first.stats.searchArea.coveredPct
        ? snapshot
        : undefined;
    },
    30_000,
  );
  assert.ok(grown.items.every((i) => i.type === 'area' && i.depth === 'thorough'));
  await waitFor('the gaps', () => hub.gaps > 0 && hub.updated.length > 0, 20_000);
  log(
    `step 2: coverage grew ${first.stats.searchArea.coveredPct.toFixed(2)} % -> ${grown.stats.searchArea.coveredPct.toFixed(2)} %, ${hub.updated.length} coverage.updated.v1 and ${hub.gaps} coverage.gaps.v1 on the hub`,
  );

  // Step 4: a degraded accuracy of 30 m gives low-accuracy coverage; 80 m gives none.
  await degradeAccuracy(runId, s1, 30, 15);
  const lowAccuracy = await waitFor(
    'low-accuracy coverage of searcher 1',
    async () => {
      const items = (await itemsOf(s1)).filter((i) => i.quality === 'low-accuracy');
      const snapshot = await coverageSnapshot(incidentId);
      return items.length > 0 && snapshot.stats.searchArea.lowAccuracySharePct > 0
        ? snapshot
        : undefined;
    },
    40_000,
  );
  log(
    `step 4: 30 m accuracy: low-accuracy coverage appeared, share ${lowAccuracy.stats.searchArea.lowAccuracySharePct.toFixed(2)} %`,
  );
  await sleep(16_000); // the 30 m injection ends
  await degradeAccuracy(runId, s1, 80, 15);
  await waitFor(
    'excluded-accuracy points of searcher 1',
    async () => (await trackOf(s1)).some((p) => p.status === 'excluded-accuracy'),
    40_000,
  );
  const degradedTrack = await trackOf(s1);
  assert.ok(
    degradedTrack
      .filter((p) => p.status === 'excluded-accuracy')
      .every((p) => p.segmentFromPrevious === undefined && p.horizontalAccuracyM >= 80),
    'a report worse than the rejection threshold has no segment of its own',
  );
  log(
    'step 4: 80 m accuracy: the reports are excluded, with no segment and no coverage of their own (the kept points around them stay joined)',
  );
  await sleep(16_000);

  // Step 5: a speed burst and a jump add no coverage and are flagged in the raw tracks.
  await speedBurst(runId, s2, 40, 10);
  await jump(runId, s3, 500);
  await waitFor(
    'the flagged segment of searcher 2 and the excluded jump of searcher 3',
    async () =>
      (await trackOf(s2)).some((p) => p.segmentFromPrevious === 'over-foot-speed') &&
      (await trackOf(s3)).some((p) => p.status === 'excluded-jump'),
    40_000,
  );
  // The displaced position of the jump is not covered by any item of that searcher (FR-603 AC 2). The burst segments are flagged
  // and produce no coverage, neither a line nor discs at their end points (FR-604 AC 1, ADR-0020 rule 1).
  await sleep(4_000); // the processing cycle
  const burstTrack = await trackOf(s2);
  const burstInterior = burstTrack.filter(
    (p, i) =>
      p.segmentFromPrevious === 'over-foot-speed' &&
      burstTrack[i + 1]?.segmentFromPrevious === 'over-foot-speed',
  );
  const s2Items = await itemsOf(s2);
  assert.ok(
    burstInterior.length > 0 && burstInterior.every((p) => !coveredBy(s2Items, p)),
    'the speed burst adds no coverage',
  );
  const jumped = (await trackOf(s3)).filter((p) => p.status === 'excluded-jump');
  const s3Items = await itemsOf(s3);
  assert.ok(
    jumped.length > 0 && jumped.every((p) => !coveredBy(s3Items, p)),
    'a jump adds no coverage',
  );
  log(
    'step 5: 40 km/h burst flagged over-foot-speed, 500 m jump flagged excluded-jump and not covered',
  );

  // Step 6: a new sweep width applies to later coverage; earlier coverage is unchanged.
  await sleep(61_000); // the coverage buckets are one minute: earlier buckets are final
  const before = await coverageSnapshot(incidentId);
  // An item is final when it ended more than a bucket (and a margin) before the newest coverage: derived from the snapshot itself.
  const newest = Math.max(...before.items.map((i) => at(i.toTime)));
  const changed = await changeCoverageSettings(incidentId, { sweepWidthM: 40 });
  log(`step 6: sweep width 40 m (incident version ${changed.version})`);
  await waitFor(
    'coverage with the new width',
    async () => (await coverageSnapshot(incidentId)).items.some((i) => i.sweepWidthM === 40),
    60_000,
  );
  const after = await coverageSnapshot(incidentId);
  const final = before.items.filter((i) => at(i.toTime) < newest - 70_000);
  assert.ok(final.length > 0, 'there is earlier coverage to compare');
  for (const item of final) {
    const same = after.items.find((i) => i.itemId === item.itemId);
    assert.ok(same, 'earlier coverage is still there');
    assert.equal(same.sweepWidthM, 20, 'earlier coverage keeps its width');
    assert.deepEqual(same.geometry, item.geometry, 'earlier coverage keeps its geometry');
  }
  log(`step 6: ${final.length} earlier items unchanged, later coverage is 40 m wide`);

  // Step 7: an uplink outage stops one searcher's coverage and the buffered reports fill the gap after the resume.
  const pausedAt = Date.now();
  const statusesBefore = hub.commStatus.length; // only statuses after the pause count
  await pauseSearcher(runId, s4);
  log(`step 7: uplink of searcher 4 paused for ${outageSec} s`);
  await waitFor(
    'no-comms of searcher 4',
    () =>
      hub.commStatus
        .slice(statusesBefore)
        .some((c) => c.participationId === s4 && c.commStatus !== 'ok'),
    outageSec * 1000,
  );
  await sleep(Math.max(0, outageSec * 1000 - (Date.now() - pausedAt)));
  // Just before the resume: nothing of the outage reached coverage (the reports are buffered in the simulator).
  const newestBefore = Math.max(...(await itemsOf(s4)).map((i) => at(i.toTime)));
  assert.ok(newestBefore < pausedAt + 8_000, 'its coverage stops growing during the outage');
  const resumedAt = Date.now();
  await resumeSearcher(runId, s4);
  const outagePoints = (points) =>
    points.filter(
      (p) => at(p.deviceTime) > pausedAt + 8_000 && at(p.deviceTime) < resumedAt - 2_000,
    );
  let seen = 'no outage point yet';
  await waitFor(
    'the buffered reports to fill the missing strip',
    async () => {
      const points = outagePoints(await trackOf(s4));
      if (points.length === 0) return undefined; // the buffered reports are not uploaded yet
      const items = await itemsOf(s4);
      // The strip walked during the outage is covered once the buffered reports arrive.
      const covered = points.filter((p) => coveredBy(items, p)).length;
      seen = `${covered} of ${points.length} outage points covered by ${items.length} items`;
      return covered >= 0.8 * points.length ? items : undefined;
    },
    60_000,
  ).catch((error) => {
    throw new Error(`${error.message} (last: ${seen})`);
  });
  log(`step 7: after the resume the strip walked during the outage is covered (${seen})`);

  assert.equal(hub.resync, 0, 'no stream.resync-required.v1 in a calm run');
  assert.deepEqual(
    [...hub.seqs],
    [...hub.seqs].sort((a, b) => a - b),
    'coverage messages arrive in ascending sequence',
  );
  assert.equal(new Set(hub.seqs).size, hub.seqs.length, 'no duplicate sequence');
} catch (error) {
  failure = error;
}

try {
  if (runId) {
    await stopRun(runId);
    log(`run stopped: ${(await getRun(runId)).state}`);
  }
} catch (error) {
  failure ??= error;
}
await connection.stop().catch(() => undefined);
if (failure) {
  console.error(`[verify] FAILED: ${failure.message}`);
  process.exit(1);
}
log('OK');
