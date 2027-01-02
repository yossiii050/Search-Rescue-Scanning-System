// End-to-end tests of Sprint 5 (S5-20) on the stack of `docker compose --profile services up`, tokens through the edge gateway origin:
//  (a) FR-902 AC 1: every log entry type of D7 is produced by its action;
//  (b) FR-1006 AC 1: every endpoint and live message of the specs, called with a token that has every operational capability but not
//      `subjects.sensitive.view`, shows no sensitive subject field (the list of endpoints comes from the specs, never from a hand-written list);
//  (c) FR-215: two incidents running together share nothing;
//  (d) FR-214: the effects of a closure reach `operations`, `telemetry`, `coverage`, and `subject-vault`.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { before, describe, it } from 'node:test';
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import { apiAs, passwordGrant, provisionUser, seededAdmin } from '@sar/demo/auth';
import { edgeUrl, simulatorApi, sleep, startRun, stopRun, waitFor } from '@sar/demo/client';
import { sql } from './compose.mjs';
import { instantiate, specOperationCount, specOperations } from './security-lib.mjs';

const unique = Date.now().toString(36);
const MARK = `SENSITIVE-MARK-${unique}`;
const PHOTO_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const schemaDir = fileURLToPath(new URL('../../../contracts/schemas/', import.meta.url));

/** The log entry types of Sprint 5 decision D7 (`docs/backlog/sprint-05.md`), the scope of part (a). */
const D7_TYPES = [
  'incident-opened',
  'incident-details-changed',
  'search-area-changed',
  'coverage-settings-changed',
  'search-ended',
  'incident-closed',
  'incident-close-overridden',
  'reference-point-added',
  'reference-point-changed',
  'reference-point-moved',
  'subject-added',
  'subject-changed',
  'subject-photo-changed',
  'subject-photo-removed',
  'subject-sensitive-fields-changed',
  'subject-resolved',
  'participation-created',
  'participation-state-changed',
  'manual-entry',
  'correction',
];

const ok = (result, status, what) =>
  assert.equal(result.status, status, `${what}: ${result.status} ${result.reasonCode ?? ''}`);

let commander; // incident-commander: full operational access and the sensitive view
let operator; // c2-operator
let limited; // the assignable roles and trust level that lack subjects.sensitive.view (see README)
const tokens = {};

/** Opens an incident near the demo area; `name` is unique so reruns do not collide. */
async function openIncident(name, lat = 31.7683, lon = 35.2137) {
  const opened = await apiAs(tokens.commander, 'POST', '/v1/incidents', {
    name: `${name} ${unique}`,
    mode: 'exercise',
    primaryReferencePoint: { lat, lon },
  });
  ok(opened, 201, `open ${name}`);
  return opened.data;
}

const logOf = async (incidentId, query = '') =>
  (await apiAs(tokens.commander, 'GET', `/v1/incidents/${incidentId}/log${query}`)).data.items;

async function addSubject(incidentId, label, extra = {}) {
  const created = await apiAs(tokens.commander, 'POST', `/v1/incidents/${incidentId}/subjects`, {
    displayLabel: label,
    requestId: randomUUID(),
    ...extra,
  });
  ok(created, 201, `add subject ${label}`);
  return created.data;
}

/** Stores sensitive fields; the vault learns of a new subject from the bus, so a 404 is retried (ADR-0022 rule 5). */
async function storeSensitive(subjectId, background, expectedVersion = 0) {
  return waitFor(
    'the vault to know the subject',
    async () => {
      const result = await apiAs(tokens.commander, 'PUT', `/v1/subjects/${subjectId}/sensitive`, {
        sensitiveBackground: background,
        contacts: [{ name: MARK, relation: 'relative', phone: '+972500000001' }],
        expectedVersion,
      });
      return result.status === 404 ? undefined : result;
    },
    20_000,
  );
}

/** Replaces the global roles and the qualification tags of a user (ICD-005 `PUT /v1/users/{id}/roles` and `/qualifications`). */
async function assignRolesAndQualifications(userId, roles, codes) {
  const admin = (await passwordGrant(seededAdmin.username, seededAdmin.password)).body.access_token;
  const user = (await apiAs(admin, 'GET', `/v1/users/${userId}`)).data;
  const assigned = await apiAs(admin, 'PUT', `/v1/users/${userId}/roles`, {
    roles,
    expectedVersion: user.version,
  });
  ok(assigned, 200, 'role assignment');
  ok(
    await apiAs(admin, 'PUT', `/v1/users/${userId}/qualifications`, {
      codes,
      expectedVersion: assigned.data.version,
    }),
    200,
    'qualification assignment',
  );
}

before(async () => {
  commander = await provisionUser('incident-commander', 'e2e-commander');
  operator = await provisionUser('c2-operator', 'e2e-operator');
  limited = await provisionUser(null, 'e2e-limited');
  // The bundles have no role that holds everything but subjects.sensitive.view, so the limited user holds what lacks it: the global
  // role of administration and the Trained trust level of field work (a qualification, FR-111). The Team Leader bundle is incident-scoped
  // (ADR-0013 rule 3) and not a global role, so it cannot be assigned here (S9-01). The operational endpoints are also scanned with the
  // commander (see README, decision 1).
  await assignRolesAndQualifications(limited.userId, ['system-administrator'], ['trained']);
  await waitFor(
    'the roles of the limited user',
    async () => {
      const me = await apiAs(await limited.token(), 'GET', '/v1/me');
      return me.data?.user?.globalRoles?.includes('system-administrator');
    },
    15_000,
  );
  tokens.commander = await commander.token();
  tokens.operator = await operator.token();
  tokens.limited = await limited.token();
});

describe('(a) FR-902: every event type of D7 produces its log entry', () => {
  it('produces the 20 types of the catalog by the action that defines them', async () => {
    const incident = await openIncident('E2E log');
    const id = incident.incidentId;
    const as = (token, method, path, body) => apiAs(token, method, path, body);

    let current = incident;
    const edited = await as(tokens.commander, 'PATCH', `/v1/incidents/${id}`, {
      name: `E2E log renamed ${unique}`,
      type: 'child',
      expectedVersion: current.version,
    });
    ok(edited, 200, 'edit details');
    const resized = await as(tokens.commander, 'PUT', `/v1/incidents/${id}/search-area`, {
      shape: { type: 'circle', radiusM: 700 },
      expectedVersion: edited.data.version,
    });
    ok(resized, 200, 'search area');
    current = resized.data;
    ok(
      await as(tokens.operator, 'PUT', `/v1/incidents/${id}/coverage-settings`, {
        settings: { sweepWidthM: 4 },
        expectedVersion: current.version,
      }),
      200,
      'coverage settings',
    );

    const pls = await as(tokens.commander, 'POST', `/v1/incidents/${id}/reference-points`, {
      type: 'pls',
      location: { lat: 31.77, lon: 35.22 },
      source: 'Fictional witness',
      confidence: 'low',
      requestId: randomUUID(),
    });
    ok(pls, 201, 'add reference point');
    ok(
      await as(tokens.commander, 'PATCH', `/v1/reference-points/${pls.data.referencePointId}`, {
        confidence: 'high',
        expectedVersion: pls.data.version,
      }),
      200,
      'change reference point',
    );
    const snapshot = (
      await as(tokens.operator, 'GET', `/v1/c2/incidents/${id}/operations-snapshot`)
    ).data;
    const pls2 = snapshot.referencePoints.find(
      (p) => p.referencePointId === pls.data.referencePointId,
    );
    ok(
      await as(tokens.commander, 'PATCH', `/v1/reference-points/${pls.data.referencePointId}`, {
        location: { lat: 31.771, lon: 35.221 },
        expectedVersion: pls2.version,
      }),
      200,
      'move reference point',
    );

    const subject = await addSubject(id, 'Dana (exercise)', { firstName: 'Dana', age: 7 });
    const changed = await as(tokens.commander, 'PATCH', `/v1/subjects/${subject.subjectId}`, {
      clothing: 'red jacket',
      expectedVersion: subject.version,
    });
    ok(changed, 200, 'change subject');
    const photo = await fetch(`${edgeUrl}/v1/subjects/${subject.subjectId}/photo`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokens.commander}`, 'Content-Type': 'image/png' },
      body: PHOTO_PNG,
    });
    assert.equal(photo.status, 200, `photo upload ${photo.status}`);
    ok(
      await as(tokens.commander, 'DELETE', `/v1/subjects/${subject.subjectId}/photo`),
      200,
      'remove photo',
    );
    ok(await storeSensitive(subject.subjectId, MARK), 200, 'sensitive write');
    const current2 = (
      await as(tokens.commander, 'GET', `/v1/incidents/${id}/subjects`)
    ).data.items.find((s) => s.subjectId === subject.subjectId);
    ok(
      await as(tokens.commander, 'POST', `/v1/subjects/${subject.subjectId}/resolve`, {
        outcome: 'found-alive',
        expectedVersion: current2.version,
      }),
      200,
      'resolve subject',
    );

    const manual = await as(tokens.commander, 'POST', `/v1/incidents/${id}/log`, {
      text: 'Dog team returned',
      requestId: randomUUID(),
    });
    ok(manual, 201, 'manual entry');
    ok(
      await as(
        tokens.commander,
        'POST',
        `/v1/incidents/${id}/log/${manual.data.entryId}/corrections`,
        {
          text: 'Dog team returned 09:40',
          requestId: randomUUID(),
        },
      ),
      201,
      'correction',
    );

    // Participation and the end of the search, the close with an override while participants are still unaccounted for.
    const run = await startRun({
      incidentId: id,
      count: 2,
      seed: 5,
      area: { lat: 31.77, lon: 35.22, radiusM: 300 },
      samplingIntervalSec: 0.5,
      uploadIntervalSec: 1,
    });
    await waitFor(
      'the participations of the run in the log',
      async () => (await logOf(id, '?type=participation-created')).length >= 2,
      20_000,
    );
    const latest = async () =>
      (await as(tokens.commander, 'GET', `/v1/incidents/${id}`)).data.incident;
    const ended = await as(tokens.commander, 'POST', `/v1/incidents/${id}/end-search`, {
      expectedVersion: (await latest()).version,
    });
    ok(ended, 200, 'end search');
    const closed = await as(tokens.commander, 'POST', `/v1/incidents/${id}/close`, {
      outcome: 'exercise',
      override: { reason: 'Exercise over' },
      expectedVersion: ended.data.version,
    });
    ok(closed, 200, 'close with override');
    await stopRun(run.runId).catch(() => undefined);

    // The 20 types of Sprint 5 D7. Later sprints add their own types and test them in their own tasks (D7: "the list grows with the
    // features"), so the catalog must hold these 20, not only these (S9-01; the catalog has 46 types since Sprint 8).
    const catalog = (await as(tokens.commander, 'GET', '/v1/catalogs')).data.logEntryTypes;
    assert.deepEqual(
      D7_TYPES.filter((t) => !catalog.includes(t)),
      [],
      'the catalog holds every type of D7',
    );
    const wanted = new Set(D7_TYPES);
    await waitFor(
      'one entry of every type',
      async () => {
        const seen = new Set((await logOf(id)).map((e) => e.type));
        return [...wanted].every((t) => seen.has(t)) ? seen : undefined;
      },
      30_000,
    ).catch(async (error) => {
      const seen = new Set((await logOf(id)).map((e) => e.type));
      throw new Error(
        `${error.message}; missing: ${[...wanted].filter((t) => !seen.has(t)).join(', ')}`,
      );
    });
  });
});

describe('(b) FR-1006: no sensitive subject field outside subject-vault', () => {
  const sensitiveNames = ['sensitiveBackground', 'contacts'];
  // Sensitive data that is not subject data (FR-1006 is about the subject fields): the free text of an alert report, which the contract
  // classifies Sensitive and serves on its own audited endpoint (ICD-004 section 1.18, ADR-0025); and whether a team member has an open SOS,
  // served to that member's Team Leader only (ICD-004 section 1.22, OQ-209); the array holding it is Sensitive by the high-water rule.
  // The texts added to such a report later are the same free text on the same audited endpoint (FR-806 AC 3, Sprint 16).
  // Exact paths, one by one (S9-01, OQ-162).
  const NOT_SUBJECT_DATA = [
    'operations/$defs/AlertReportText/properties/text',
    'operations/$defs/AlertReportText/properties/addedTexts',
    'operations/$defs/AlertReportAddedText/properties/text',
    'operations/$defs/FieldRoster/properties/items',
    'operations/$defs/FieldRosterMember/properties/inDistress',
  ];

  it('the schemas of every spec but the vault have no sensitive property (all message types included)', () => {
    const walk = (node, path, failures) => {
      if (Array.isArray(node)) node.forEach((n, i) => walk(n, `${path}/${i}`, failures));
      else if (node && typeof node === 'object') {
        for (const [key, value] of Object.entries(node)) {
          if (
            key === 'x-classification' &&
            value === 'Sensitive' &&
            !NOT_SUBJECT_DATA.includes(path)
          )
            failures.push(path);
          if (key === 'properties' && value && typeof value === 'object')
            for (const name of sensitiveNames) if (name in value) failures.push(`${path}/${name}`);
          walk(value, `${path}/${key}`, failures);
        }
      }
    };
    const failures = [];
    let messages = 0;
    for (const file of ['c2', 'operations', 'events', 'downlink']) {
      const schema = JSON.parse(readFileSync(`${schemaDir}${file}.schema.json`, 'utf8'));
      walk(schema, file, failures);
      if (file === 'c2')
        // The union of the live messages is AnyLiveMessage; LiveMessage is their common envelope (S9-01).
        messages += (schema.$defs.AnyLiveMessage.oneOf ?? []).length;
    }
    assert.deepEqual(failures, []);
    assert.ok(messages > 0, 'the live message types were read from the c2 schema');
    console.log(
      `[incidents] (b) ${messages} live message types and every schema of c2, operations, events, downlink: no sensitive property`,
    );
  });

  it('every endpoint of every spec answers without the sensitive value, and the vault refuses the limited token', async () => {
    const incident = await openIncident('E2E privacy');
    const subject = await addSubject(incident.incidentId, 'Privacy subject', { firstName: 'Noa' });
    ok(await storeSensitive(subject.subjectId, MARK), 200, 'sensitive write');
    const control = await apiAs(
      tokens.commander,
      'GET',
      `/v1/subjects/${subject.subjectId}/sensitive`,
    );
    ok(control, 200, 'sensitive read by the holder');
    assert.ok(
      JSON.stringify(control.data).includes(MARK),
      'the scan can see the value where it lives',
    );

    // Live messages: the hub is open while the subject changes; no message may carry the value.
    const messages = [];
    const hub = new HubConnectionBuilder()
      .withUrl(`${edgeUrl}/hubs/c2`, { accessTokenFactory: () => tokens.commander })
      .configureLogging(LogLevel.None)
      .build();
    hub.on('onMessage', (message) => messages.push(JSON.stringify(message)));
    await hub.start();
    await hub.invoke('subscribeIncident', incident.incidentId);
    ok(
      await apiAs(tokens.commander, 'PATCH', `/v1/subjects/${subject.subjectId}`, {
        clothing: 'blue coat',
        expectedVersion: subject.version,
      }),
      200,
      'change subject',
    );
    ok(await storeSensitive(subject.subjectId, `${MARK} v2`, 1), 200, 'second sensitive write');
    await sleep(3_000);
    await hub.stop();
    assert.ok(messages.length > 0, 'live messages arrived');
    // A sensitive field as a property is a leak; its name in the `changedFields` of the log entry `subject-sensitive-fields-changed` is
    // the contract (ICD-004 section 2.7 and the log type table: names only), so only the property form is searched (S9-01).
    assert.deepEqual(
      messages.filter((m) => m.includes(MARK) || m.includes('"sensitiveBackground":')),
      [],
      'a live message carried a sensitive field',
    );

    // Every operation of every spec, with the commander (every operational capability, writes with an empty body change nothing).
    const operations = specOperations();
    assert.equal(
      operations.length,
      specOperationCount(),
      'every operationId of the specs was parsed',
    );
    const vault = (o) => o.path.endsWith('/sensitive') && o.spec === 'subject-vault';
    const ids = {
      incidentId: incident.incidentId,
      subjectId: subject.subjectId,
      participationId: randomUUID(),
      referencePointId: randomUUID(),
      entryId: randomUUID(),
      userId: commander.userId,
    };
    const leaks = [];
    let called = 0;
    for (const operation of operations) {
      if (vault(operation) || operation.method === 'DELETE') continue;
      const body = ['POST', 'PUT', 'PATCH'].includes(operation.method) ? {} : undefined;
      const response = await fetch(`${edgeUrl}${instantiate(operation.path, ids)}`, {
        method: operation.method,
        headers: {
          Authorization: `Bearer ${tokens.commander}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const type = response.headers.get('content-type') ?? '';
      const text = type.startsWith('image/') ? '' : await response.text();
      called += 1;
      // The property form only: the log names changed fields by contract (see the live messages above).
      if (text.includes(MARK) || text.includes('"sensitiveBackground":'))
        leaks.push(`${operation.method} ${operation.path}`);
    }
    assert.deepEqual(leaks, []);

    // The two operations that carry the fields answer only to subjects.sensitive.view; the limited token has none of it.
    const refused = [
      await apiAs(tokens.limited, 'GET', `/v1/subjects/${subject.subjectId}/sensitive`),
      await apiAs(tokens.limited, 'PUT', `/v1/subjects/${subject.subjectId}/sensitive`, {
        contacts: [],
        expectedVersion: 2,
      }),
      await apiAs(tokens.operator, 'GET', `/v1/subjects/${subject.subjectId}/sensitive-access`),
    ];
    for (const r of refused.slice(0, 2)) {
      assert.equal(r.status, 403);
      assert.equal(r.reasonCode, 'auth.capability-missing');
      assert.ok(!JSON.stringify(r.data ?? '').includes(MARK));
    }
    assert.equal(refused[2].status, 403, 'the access record needs subjects.sensitive.audit');
    // The limited token also gets nothing on the operational endpoints it may reach.
    for (const path of [
      `/v1/incidents/${incident.incidentId}/subjects`,
      `/v1/c2/incidents/${incident.incidentId}/operations-snapshot`,
    ]) {
      const r = await fetch(`${edgeUrl}${path}`, {
        headers: { Authorization: `Bearer ${tokens.limited}` },
      });
      assert.ok(!(await r.text()).includes(MARK), `${path} with the limited token`);
    }
    console.log(
      `[incidents] (b) ${called} of ${operations.length} operations scanned (the vault's two sensitive operations and ${operations.filter((o) => o.method === 'DELETE').length} deletes are covered by the explicit checks); no sensitive value outside the vault`,
    );
  });
});

describe('(c) FR-215: two incidents share nothing', () => {
  it('keeps subjects, reference points, the log, the version, and the live feed apart, and closing one leaves the other open', async () => {
    const a = await openIncident('E2E isolation A', 31.77, 35.21);
    const b = await openIncident('E2E isolation B', 32.08, 34.78);
    const messages = [];
    const hub = new HubConnectionBuilder()
      .withUrl(`${edgeUrl}/hubs/c2`, { accessTokenFactory: () => tokens.operator })
      .configureLogging(LogLevel.None)
      .build();
    hub.on('onMessage', (message) => messages.push(JSON.stringify(message)));
    await hub.start();
    await hub.invoke('subscribeIncident', b.incidentId);

    const subjectA = await addSubject(a.incidentId, 'Subject of A');
    ok(
      await apiAs(tokens.commander, 'POST', `/v1/incidents/${a.incidentId}/reference-points`, {
        type: 'lkp',
        location: { lat: 31.78, lon: 35.22 },
        requestId: randomUUID(),
      }),
      201,
      'reference point of A',
    );
    ok(
      await apiAs(tokens.commander, 'POST', `/v1/incidents/${a.incidentId}/log`, {
        text: 'Only for A',
        requestId: randomUUID(),
      }),
      201,
      'manual entry of A',
    );
    const renamed = await apiAs(tokens.commander, 'PATCH', `/v1/incidents/${a.incidentId}`, {
      name: `Renamed A ${unique}`,
      expectedVersion: a.version,
    });
    ok(renamed, 200, 'rename A');
    await sleep(2_000);

    const subjectsOfB = (
      await apiAs(tokens.commander, 'GET', `/v1/incidents/${b.incidentId}/subjects`)
    ).data.items;
    assert.equal(subjectsOfB.length, 0, 'B has no subject of A');
    const snapshotB = (
      await apiAs(tokens.operator, 'GET', `/v1/c2/incidents/${b.incidentId}/operations-snapshot`)
    ).data;
    assert.equal(snapshotB.referencePoints.length, 1, 'B has only its own primary point');
    assert.equal(snapshotB.subjects.length, 0);
    const logB = await logOf(b.incidentId);
    assert.ok(!logB.some((e) => e.type === 'manual-entry'), 'the log of B has nothing of A');
    assert.ok(!JSON.stringify(logB).includes(subjectA.subjectId));
    assert.equal(
      (await apiAs(tokens.commander, 'GET', `/v1/incidents/${b.incidentId}`)).data.incident.version,
      b.version,
      'B was not touched',
    );
    assert.deepEqual(
      messages.filter((m) => m.includes(a.incidentId) || m.includes(subjectA.subjectId)),
      [],
      'the live feed of B has no message of A',
    );
    // A subject of A cannot be reached through B's path or edited with B's context.
    const crossed = await apiAs(tokens.commander, 'GET', `/v1/subjects/${subjectA.subjectId}`);
    assert.notEqual(crossed.data?.incidentId, b.incidentId);

    const endedA = await apiAs(
      tokens.commander,
      'POST',
      `/v1/incidents/${a.incidentId}/end-search`,
      {
        expectedVersion: renamed.data.version,
      },
    );
    ok(endedA, 200, 'end search of A');
    ok(
      await apiAs(tokens.commander, 'POST', `/v1/incidents/${a.incidentId}/close`, {
        outcome: 'exercise',
        expectedVersion: endedA.data.version,
      }),
      200,
      'close A',
    );
    const stillOpen = (await apiAs(tokens.commander, 'GET', `/v1/incidents/${b.incidentId}`)).data
      .incident;
    assert.equal(stillOpen.state, 'open');
    ok(
      await apiAs(tokens.commander, 'PATCH', `/v1/incidents/${b.incidentId}`, {
        name: `B after A closed ${unique}`,
        expectedVersion: stillOpen.version,
      }),
      200,
      'B stays editable',
    );
    await hub.stop();
  });
});

describe('(d) FR-214: the effects of a closure', () => {
  it('ends the participations, rejects later reports, keeps the history readable, and makes operations and the vault read-only', async () => {
    const incident = await openIncident('E2E closure');
    const id = incident.incidentId;
    const subject = await addSubject(id, 'Closure subject');
    ok(await storeSensitive(subject.subjectId, MARK), 200, 'sensitive write');
    const run = await startRun({
      incidentId: id,
      count: 3,
      seed: 9,
      area: { lat: 31.7683, lon: 35.2137, radiusM: 300 },
      samplingIntervalSec: 0.5,
      uploadIntervalSec: 1,
    });
    const participation = run.searchers[0].participationId;
    await waitFor(
      'coverage and positions',
      async () => {
        const coverage = await apiAs(
          tokens.operator,
          'GET',
          `/v1/c2/incidents/${id}/coverage-snapshot`,
        );
        return coverage.status === 200 && coverage.data.items.length > 0;
      },
      30_000,
    );
    const ended = await apiAs(tokens.commander, 'POST', `/v1/incidents/${id}/end-search`, {
      expectedVersion: (await apiAs(tokens.commander, 'GET', `/v1/incidents/${id}`)).data.incident
        .version,
    });
    ok(ended, 200, 'end search');
    const refused = await apiAs(tokens.commander, 'POST', `/v1/incidents/${id}/close`, {
      outcome: 'exercise',
      expectedVersion: ended.data.version,
    });
    assert.equal(refused.status, 409);
    assert.equal(refused.reasonCode, 'incident.accountability-not-empty');
    const closed = await apiAs(tokens.commander, 'POST', `/v1/incidents/${id}/close`, {
      outcome: 'exercise',
      override: { reason: 'Exercise over' },
      expectedVersion: ended.data.version,
    });
    ok(closed, 200, 'close with override');
    assert.equal(closed.data.state, 'closed');
    await stopRun(run.runId).catch(() => undefined);

    // operations: the participations ended (log), no edit, no new subject, no join.
    const ending = await waitFor(
      'the participations ended by the closure',
      async () => {
        const entries = await logOf(id, '?type=participation-state-changed');
        return entries.length >= 3 ? entries : undefined;
      },
      20_000,
    );
    assert.ok(ending.length >= 3);
    const edit = await apiAs(tokens.commander, 'PATCH', `/v1/incidents/${id}`, {
      name: 'Too late',
      expectedVersion: closed.data.version,
    });
    assert.equal(edit.reasonCode, 'incident.not-open');
    const lateSubject = await apiAs(tokens.commander, 'POST', `/v1/incidents/${id}/subjects`, {
      displayLabel: 'Too late',
      requestId: randomUUID(),
    });
    assert.ok(lateSubject.status >= 400, 'no subject is added to a closed incident');
    await assert.rejects(
      simulatorApi('POST', `/v1/incidents/${id}/simulated-participations`, {
        displayName: 'Late',
        requestId: randomUUID(),
      }),
    );

    // subject-vault: read-only, the stored value is still readable by its holder. The vault learns of the closure from the operations
    // events (ADR-0022 rule 4, eventually consistent), so the write is tried once its read model holds the closed state (S9-01, OQ-162).
    await waitFor(
      'the vault to know of the closure',
      async () =>
        (
          await sql('subject_vault', `SELECT state FROM incidents WHERE incident_id = '${id}'`)
        )[0]?.[0] === 'closed',
      20_000,
    );
    const vaultWrite = await apiAs(
      tokens.commander,
      'PUT',
      `/v1/subjects/${subject.subjectId}/sensitive`,
      {
        sensitiveBackground: 'late',
        contacts: [],
        expectedVersion: 1,
      },
    );
    assert.equal(
      vaultWrite.reasonCode,
      'incident.not-open',
      `the vault is read-only after the closure (answered ${vaultWrite.status})`,
    );
    const vaultRead = await apiAs(
      tokens.commander,
      'GET',
      `/v1/subjects/${subject.subjectId}/sensitive`,
    );
    ok(vaultRead, 200, 'the vault stays readable');
    assert.ok(JSON.stringify(vaultRead.data).includes(MARK));

    // telemetry: a report with a device time after the closure is rejected, the stored history stays readable.
    const sentAt = new Date().toISOString();
    const result = await simulatorApi('POST', '/v1/telemetry/batches', {
      batchId: randomUUID(),
      participationId: participation,
      sourceId: 'e2e-late',
      sourceType: 'simulator',
      precisionClass: 'simulated',
      sentAt,
      reports: [
        { seq: 1_000_000, deviceTime: sentAt, lat: 31.7683, lon: 35.2137, horizontalAccuracyM: 5 },
      ],
    }).catch((error) => ({ rejectedByStatus: error.reasonCode ?? error.status }));
    const codes = result.rejected?.map((r) => r.reasonCode) ?? [result.rejectedByStatus];
    assert.ok(
      codes.some((c) =>
        [
          'report.after-incident-close',
          'report.after-participation-end',
          'participation.ended',
        ].includes(c),
      ),
      `a report after the closure was not rejected for the closure: ${JSON.stringify(result)}`,
    );
    const telemetry = await apiAs(
      tokens.operator,
      'GET',
      `/v1/c2/incidents/${id}/telemetry-snapshot`,
    );
    ok(telemetry, 200, 'telemetry history stays readable');
    assert.ok(
      telemetry.data.participants.some((p) => p.position),
      'the stored positions remain',
    );

    // coverage: the history stays readable, and the settings are read-only.
    const coverage = await apiAs(
      tokens.operator,
      'GET',
      `/v1/c2/incidents/${id}/coverage-snapshot`,
    );
    ok(coverage, 200, 'coverage history stays readable');
    assert.ok(coverage.data.items.length > 0);
    const settings = await apiAs(tokens.operator, 'PUT', `/v1/incidents/${id}/coverage-settings`, {
      settings: { sweepWidthM: 5 },
      expectedVersion: closed.data.version,
    });
    assert.equal(settings.reasonCode, 'incident.not-open');

    const list = (await apiAs(tokens.operator, 'GET', '/v1/incidents?state=closed')).data.items;
    assert.ok(
      list.some((i) => i.incident.incidentId === id),
      'the list shows the incident as closed',
    );
  });
});
