#!/usr/bin/env node
// Demo steps 1 to 11 of Sprint 5 (incident management, subjects, event log) at the API level (S5-19; the C2 shows the same in the browser, docs/runbooks).
// Needs the stack of `docker compose --profile services up` (or `full`). Development only: users are registered through the Keycloak admin API.
// Prints the curl commands of the steps that show a rejection (6, 9, 11). Exits non-zero with the reason when a step fails.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { apiAs, provisionUser } from './auth.mjs';
import {
  edgeUrl,
  getRun,
  simulatorApi,
  startRun,
  stopRun,
  telemetrySnapshot,
  waitFor,
} from './client.mjs';

const log = (step, message) => console.log(`[incident-demo] step ${step}: ${message}`);
const curl = (token, method, path, body) =>
  `  curl -i -X ${method} ${edgeUrl}${path} -H "Authorization: Bearer ${token}"${body ? ` -H 'Content-Type: application/json' -d '${JSON.stringify(body)}'` : ''}`;
const ok = (result, status, what) =>
  assert.equal(result.status, status, `${what}: ${result.status} ${result.reasonCode ?? ''}`);
const PHOTO_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

// Step 1: the two users of the demo (the Incident Commander of browser 1 and the C2 Operator of browser 2) and a Trained user without C2 access.
const commanderUser = await provisionUser('incident-commander', 'commander');
const operatorUser = await provisionUser('c2-operator', 'operator');
// `trained` is a qualification, not a global role (ICD-005 §1.2: system-administrator, incident-commander, c2-operator, exercise-controller),
// so this user gets no role: it only needs to lack the capabilities the steps below check for (a role code the server does not know answers 422).
const trainedUser = await provisionUser(undefined, 'trained');
const commander = await commanderUser.token();
const operator = await operatorUser.token();
const trained = await trainedUser.token();
const empty = await apiAs(commander, 'GET', '/v1/incidents?state=open');
ok(empty, 200, 'incident list');
log(
  1,
  `Incident Commander ${commanderUser.username} and C2 Operator ${operatorUser.username} created; the list shows ${empty.data.items.length} open incidents (the demo is repeatable)`,
);

// Step 2: open an incident with a name and a point; the second browser sees it; the log says "incident opened" (FR-201, FR-202, FR-216, FR-901).
const opened = await apiAs(commander, 'POST', '/v1/incidents', {
  name: `Sprint 5 demo ${Date.now().toString(36)}`,
  mode: 'exercise',
  primaryReferencePoint: { lat: 31.7683, lon: 35.2137 },
});
ok(opened, 201, 'open incident');
const id = opened.data.incidentId;
const listed = await waitFor(
  "the incident in the operator's list",
  async () => {
    const list = await apiAs(operator, 'GET', '/v1/incidents?state=open');
    return list.data.items.find((i) => i.incident.incidentId === id);
  },
  10_000,
);
assert.equal(listed.incident.mode, 'exercise', 'the exercise banner comes from the mode');
const openedLog = (await apiAs(commander, 'GET', `/v1/incidents/${id}/log`)).data.items;
assert.ok(openedLog.some((e) => e.type === 'incident-opened'));
log(
  2,
  `incident ${id} opened (${opened.data.mode}); the operator's list shows it; the log has "incident-opened"`,
);

// Step 3: a second incident; nothing is shared (FR-215).
const second = (
  await apiAs(commander, 'POST', '/v1/incidents', {
    name: 'Second incident',
    mode: 'exercise',
    primaryReferencePoint: { lat: 32.08, lon: 34.78 },
  })
).data;
assert.equal(
  (await apiAs(commander, 'GET', `/v1/incidents/${second.incidentId}/log`)).data.items.length,
  openedLog.length,
  'each incident has its own log',
);
assert.equal(
  (await apiAs(commander, 'GET', `/v1/incidents/${second.incidentId}/subjects`)).data.items.length,
  0,
);
log(3, 'two incidents run side by side with separate state');

// Step 4: type, sensitivity, and the search-area radius; the operator sees both within 10 s (FR-203, FR-204, FR-207, NFR-104).
let current = opened.data;
const edited = await apiAs(commander, 'PATCH', `/v1/incidents/${id}`, {
  type: 'child',
  sensitivity: 'sensitive',
  expectedVersion: current.version,
});
ok(edited, 200, 'edit');
const resized = await apiAs(commander, 'PUT', `/v1/incidents/${id}/search-area`, {
  shape: { type: 'circle', radiusM: 800 },
  expectedVersion: edited.data.version,
});
ok(resized, 200, 'search area');
current = resized.data;
await waitFor(
  'the operator sees the new type and radius',
  async () => {
    const seen = (await apiAs(operator, 'GET', `/v1/incidents/${id}`)).data.incident;
    return (
      seen.type === 'child' &&
      seen.sensitivity === 'sensitive' &&
      seen.searchAreaShape.radiusM === 800
    );
  },
  10_000,
);
log(4, 'type child, sensitivity sensitive, radius 800 m; the operator sees them');

// Step 5: two subjects, one with a photo; sensitive background and contacts go to the vault; the log names the fields only (FR-208, FR-209, FR-1006).
const add = async (label, extra = {}) => {
  const created = await apiAs(commander, 'POST', `/v1/incidents/${id}/subjects`, {
    displayLabel: label,
    requestId: randomUUID(),
    ...extra,
  });
  ok(created, 201, `add subject ${label}`);
  return created.data;
};
const subjectOne = await add('Dana (exercise)', {
  firstName: 'Dana',
  age: 7,
  description: 'Fictional exercise subject',
  clothing: 'red jacket',
});
const subjectTwo = await add('Unknown');
const photo = await fetch(`${edgeUrl}/v1/subjects/${subjectOne.subjectId}/photo`, {
  method: 'PUT',
  headers: { Authorization: `Bearer ${commander}`, 'Content-Type': 'image/png' },
  body: PHOTO_PNG,
});
assert.equal(photo.status, 200, `photo upload ${photo.status}`);
const SECRET = 'Fictional medical background (exercise data)';
const sensitiveUrl = `/v1/subjects/${subjectOne.subjectId}/sensitive`;
const stored = await waitFor(
  'the vault knows the subject',
  async () => {
    const result = await apiAs(commander, 'PUT', sensitiveUrl, {
      sensitiveBackground: SECRET,
      contacts: [{ name: 'Fictional Parent', relation: 'mother', phone: '+972500000001' }],
      expectedVersion: 0,
    });
    return result.status === 404 ? undefined : result;
  },
  15_000,
);
ok(stored, 200, 'sensitive write');
const fieldsEntry = await waitFor(
  'the log entry of the sensitive change',
  async () => {
    const entries = (
      await apiAs(commander, 'GET', `/v1/incidents/${id}/log?type=subject-sensitive-fields-changed`)
    ).data.items;
    return entries[0];
  },
  15_000,
);
assert.deepEqual(fieldsEntry.data.changedFields.toSorted(), ['contacts', 'sensitiveBackground']);
assert.ok(
  !JSON.stringify(fieldsEntry).includes('Fictional medical'),
  'the log never holds a sensitive value',
);
log(
  5,
  'two subjects, a photo, sensitive fields in the vault; the log says: sensitive fields changed: contacts, sensitiveBackground',
);

// Step 6: operations never serves a sensitive field; the vault refuses a token without subjects.sensitive.view; the access record lists the view (FR-1006, FR-1007).
const snapshot = await fetch(`${edgeUrl}/v1/c2/incidents/${id}/operations-snapshot`, {
  headers: { Authorization: `Bearer ${operator}` },
});
const snapshotText = await snapshot.text();
assert.equal(snapshot.status, 200);
assert.ok(
  !snapshotText.includes('Fictional medical') &&
    !snapshotText.includes('sensitiveBackground') &&
    !snapshotText.includes('contacts'),
  'the snapshot has no sensitive field',
);
const refused = await apiAs(trained, 'GET', sensitiveUrl);
assert.equal(refused.status, 403);
assert.equal(refused.reasonCode, 'auth.capability-missing');
const read = await apiAs(commander, 'GET', sensitiveUrl);
ok(read, 200, 'sensitive read');
assert.equal(read.data.sensitiveBackground, SECRET);
const access = await apiAs(
  commander,
  'GET',
  `/v1/subjects/${subjectOne.subjectId}/sensitive-access`,
);
ok(access, 200, 'access record');
assert.ok(access.data.items.length >= 1, 'the access record lists the view');
log(
  6,
  "the snapshot has no sensitive field; the vault refuses a token without subjects.sensitive.view; the access record lists the commander's view. Try it:",
);
console.log(
  curl(operator, 'GET', `/v1/c2/incidents/${id}/operations-snapshot`).replace('-i ', '-s ') +
    ' | grep -c sensitive   # prints 0',
);
console.log(curl(trained, 'GET', sensitiveUrl));

// Step 7: a PLS point; moving the primary moves the search circle (FR-205, FR-206, FR-207 AC 3).
const pls = await apiAs(commander, 'POST', `/v1/incidents/${id}/reference-points`, {
  type: 'pls',
  location: { lat: 31.77, lon: 35.22 },
  source: 'Fictional witness',
  confidence: 'medium',
  requestId: randomUUID(),
});
ok(pls, 201, 'add reference point');
const primary = (
  await apiAs(operator, 'GET', `/v1/c2/incidents/${id}/operations-snapshot`)
).data.referencePoints.find((p) => p.isPrimary);
const moved = await apiAs(commander, 'PATCH', `/v1/reference-points/${primary.referencePointId}`, {
  location: { lat: 31.775, lon: 35.22 },
  expectedVersion: primary.version,
});
ok(moved, 200, 'move the primary');
const after = (await apiAs(commander, 'GET', `/v1/incidents/${id}`)).data.incident;
assert.equal(after.primaryReferencePoint.lat, 31.775);
log(7, 'PLS added; the primary point moved and the search circle moved with it');

// Step 8: the Sprint 3 simulation; coverage appears within 5 s of the reports (NFR-105).
const run = await startRun({
  incidentId: id,
  count: 4,
  seed: 3,
  area: { lat: 31.775, lon: 35.22, radiusM: 400 },
  samplingIntervalSec: 0.5,
  uploadIntervalSec: 1,
});
const started = Date.now();
await waitFor(
  'coverage in the snapshot',
  async () => {
    const coverage = await apiAs(operator, 'GET', `/v1/c2/incidents/${id}/coverage-snapshot`);
    return coverage.status === 200 && coverage.data.items.length > 0 ? coverage.data : undefined;
  },
  15_000,
);
log(
  8,
  `${run.searchers.length} simulated searchers; coverage appeared ${Date.now() - started} ms after the run started (NFR-105 is measured in docs/performance/coverage-latency.md)`,
);

// Step 9: a manual entry and a correction; filters; a Trained user is refused (FR-903 to FR-906).
const manual = await apiAs(commander, 'POST', `/v1/incidents/${id}/log`, {
  text: 'Dog team returned 09:30',
  requestId: randomUUID(),
});
ok(manual, 201, 'manual entry');
const correction = await apiAs(
  commander,
  'POST',
  `/v1/incidents/${id}/log/${manual.data.entryId}/corrections`,
  { text: 'Dog team returned 09:40', requestId: randomUUID() },
);
ok(correction, 201, 'correction');
assert.equal(correction.data.correctsEntryId, manual.data.entryId);
const filtered = (
  await apiAs(
    operator,
    'GET',
    `/v1/incidents/${id}/log?type=manual-entry&type=correction&actor=${encodeURIComponent(manual.data.actor)}`,
  )
).data.items;
assert.deepEqual(
  filtered.map((e) => e.type),
  ['correction', 'manual-entry'],
);
const deniedLog = await apiAs(trained, 'GET', `/v1/incidents/${id}/log`);
assert.equal(deniedLog.status, 403);
log(
  9,
  'manual entry and correction (both shown); the filter by type and actor works; a Trained user is refused. Try it:',
);
console.log(curl(trained, 'GET', `/v1/incidents/${id}/log`));

// Step 10: resolve the subjects; the search does not end by itself; end the search; joins are refused, positions keep arriving (FR-210, FR-211).
// The version moved on with the photo and the sensitive fields (FR-709), so read the current one instead of guessing how often it changed.
const subjectVersion = async (subjectId) =>
  (await apiAs(commander, 'GET', `/v1/incidents/${id}/subjects`)).data.items.find(
    (s) => s.subjectId === subjectId,
  ).version;
const first = await apiAs(commander, 'POST', `/v1/subjects/${subjectOne.subjectId}/resolve`, {
  outcome: 'found-alive',
  expectedVersion: await subjectVersion(subjectOne.subjectId),
});
ok(first, 200, 'resolve one');
assert.equal(
  (await apiAs(commander, 'GET', `/v1/incidents/${id}/subjects`)).data.allSubjectsResolved,
  false,
);
const last = await apiAs(commander, 'POST', `/v1/subjects/${subjectTwo.subjectId}/resolve`, {
  outcome: 'found-alive',
  expectedVersion: await subjectVersion(subjectTwo.subjectId),
});
ok(last, 200, 'resolve two');
assert.equal(
  (await apiAs(commander, 'GET', `/v1/incidents/${id}/subjects`)).data.allSubjectsResolved,
  true,
  'the C2 prompts to end the search',
);
assert.equal(
  (await apiAs(commander, 'GET', `/v1/incidents/${id}`)).data.incident.state,
  'open',
  'nothing ends automatically',
);
const ended = await apiAs(commander, 'POST', `/v1/incidents/${id}/end-search`, {
  expectedVersion: (await apiAs(commander, 'GET', `/v1/incidents/${id}`)).data.incident.version,
});
ok(ended, 200, 'end search');
assert.equal(ended.data.subStatus, 'demobilizing');
await assert.rejects(
  simulatorApi('POST', `/v1/incidents/${id}/simulated-participations`, {
    displayName: 'Late',
    requestId: randomUUID(),
  }),
  (error) => error.reasonCode === 'incident.not-accepting-joins' || error.status === 422,
);
const beforePositions = (await telemetrySnapshot(id)).participants.filter((p) => p.position).length;
assert.ok(beforePositions > 0, 'positions still arrive while demobilizing');
log(
  10,
  'subject 1 resolved (the search continues); subject 2 resolved (the C2 prompts); the search ended: Demobilizing; a new join was refused; positions continue',
);

// Step 11: close is refused while participants are unaccounted for; override with a reason closes it; it is read-only everywhere (FR-212 to FR-214, FR-1011).
const blocked = await apiAs(commander, 'POST', `/v1/incidents/${id}/close`, {
  outcome: 'exercise',
  expectedVersion: ended.data.version,
});
assert.equal(blocked.status, 409);
assert.equal(blocked.reasonCode, 'incident.accountability-not-empty');
assert.ok(
  blocked.data.data.unaccounted.length > 0,
  'the rejection lists the unaccounted participants',
);
await stopRun(run.runId).catch(() => undefined); // the run's participations are checked out by the simulator; the commander still overrides for any left
const overridden = await apiAs(commander, 'POST', `/v1/incidents/${id}/close`, {
  outcome: 'exercise',
  override: { reason: 'Exercise over, devices left on' },
  expectedVersion: ended.data.version,
});
ok(overridden, 200, 'close with override');
assert.equal(overridden.data.state, 'closed');
const rejectedEdit = await apiAs(commander, 'PATCH', `/v1/incidents/${id}`, {
  name: 'Too late',
  expectedVersion: overridden.data.version,
});
assert.equal(rejectedEdit.reasonCode, 'incident.not-open');
// The vault learns that the incident is closed from the bus (a projection), so right after the close its write can still succeed for a moment. The check waits
// until the vault refuses. It also checks the version before the state of the incident, so every try carries the current version.
const rejectedVault = await waitFor(
  'the vault refuses the write of a closed incident',
  async () => {
    const now = await apiAs(commander, 'GET', sensitiveUrl);
    const attempt = await apiAs(commander, 'PUT', sensitiveUrl, {
      sensitiveBackground: 'late',
      contacts: [],
      expectedVersion: now.data.version,
    });
    return attempt.reasonCode === 'incident.not-open' ? attempt : undefined;
  },
  15_000,
);
assert.equal(rejectedVault.reasonCode, 'incident.not-open', 'the vault is read-only too');
const closedList = (await apiAs(operator, 'GET', '/v1/incidents?state=closed')).data.items;
assert.ok(
  closedList.some((i) => i.incident.incidentId === id),
  'the list shows it as closed',
);
log(
  11,
  'close refused with the unaccounted list; closed with an override and a reason; read-only everywhere including the vault. Try it (the closed incident rejects):',
);
console.log(
  curl(commander, 'PATCH', `/v1/incidents/${id}`, {
    name: 'Too late',
    expectedVersion: overridden.data.version,
  }),
);
console.log('[incident-demo] done');
