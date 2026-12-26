// End-to-end test of Sprint 7 (S7-11) on the stack of `docker compose --profile full up`: the backend side of demo steps 3 to 16 of
// docs/backlog/sprint-07.md section 5 (priority events, alerts, downlink, broadcasts), through the edge gateway origin. The expectations come from
// the demo script, the SRS, and ICD-004 sections 1.18 to 1.20. UI effects (takeover, sound, ring, marker, panel) are the C2 spec
// (`sprint7-c2.spec.mjs`); here the data each of them is drawn from is asserted.
//
// The searchers are the personas of tools/demo/scenarios/sprint-07.json, run by the simulator (uploads, downlink, acknowledgements, invitations,
// tasks, the battery drain). The priority events are sent by the test itself, as each step needs them, with the simulator's client credentials
// through `telemetry`. Steps 10 to 12 need a silence longer than T2 (600 s by default, FR-511): the silences start early, the other steps run in the
// meantime, and the suite then waits for T2. It takes about 12 minutes.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { apiAs, decode, provisionUser } from '../../../tools/demo/src/auth.mjs';
import {
  connectHub,
  createClientCredentialsProvider,
  getRun,
  pauseSearcher,
  resumeSearcher,
  sleep,
  startRun,
  stopRun,
  waitFor,
} from '../../../tools/demo/src/client.mjs';
import { closeExerciseIncident } from '../../../tools/demo/src/field-demo-lib.mjs';

const scenario = JSON.parse(
  readFileSync(new URL('../../../tools/demo/scenarios/sprint-07.json', import.meta.url), 'utf8'),
);
const POINT = { lat: 31.7683, lon: 35.2137 };
const TAKEOVER_MS = 5_000; // demo step 3 and NFR-102
const T2_MS = 600_000; // FR-511, the deployment default of this stack

const log = (step, message) => console.log(`  step ${step}: ${message}`);
const ok = (result, status, what) =>
  assert.equal(result.status, status, `${what}: ${result.status} ${result.reasonCode ?? ''}`);

/** A token that is renewed before it expires (a sign-in per use would hit the edge limit of 30 per minute). */
function cached(fetchToken) {
  let token;
  let renewAt = 0;
  return async () => {
    if (!token || Date.now() > renewAt) {
      token = await fetchToken();
      renewAt = decode(token).exp * 1000 - 60_000;
    }
    return token;
  };
}

const simulatorTokens = createClientCredentialsProvider();
const simulator = async (method, path, body) =>
  apiAs(await simulatorTokens.getToken(), method, path, body);

let commander;
let operator;
let incidentId;
let secondIncidentId;
let runId;
const hubs = {};
const connections = [];
const people = {}; // by index in the run, from 1
let alpha;
let bravo;
let extra; // a participation of Bravo driven by the test, to see `delivered` apart from `acknowledged`
const silent = {}; // index -> time of the pause
const raisedAlerts = new Set();
let subjectFoundText;

async function user(role, label) {
  const account = await provisionUser(role, label);
  const token = cached(account.token);
  const call = async (method, path, body) => apiAs(await token(), method, path, body);
  return { ...account, token, call };
}

/** A C2 connection subscribed to an incident; every message is kept with its local receive time. */
async function c2Hub(accessToken, incident) {
  const messages = [];
  const { connection, subscribed } = await connectHub(
    incident,
    (message) => {
      messages.push({ ...message, receivedAtLocal: Date.now() }); // no return value: SignalR would send it back
    },
    { accessToken },
  );
  const state = { connection, subscribed, messages, closed: false };
  connection.onclose(() => (state.closed = true));
  connections.push(connection);
  return state;
}

const alertMessages = (hub) => hub.messages.filter((m) => m.type === 'alert.upserted.v1');

/** The first live `alert.upserted.v1` of a connection that matches. */
const liveAlert = (hub, what, predicate, timeoutMs = 20_000) =>
  waitFor(
    what,
    () => {
      assert.equal(hub.closed, false, 'the C2 hub connection stayed open');
      return alertMessages(hub).find((m) => predicate(m.data));
    },
    timeoutMs,
    50,
  );

const snapshot = async (id = incidentId, caller = commander) => {
  const result = await caller.call('GET', `/v1/c2/incidents/${id}/operations-snapshot`);
  ok(result, 200, 'operations snapshot');
  return result.data;
};
const alerts = async (state = 'open', id = incidentId) => {
  const result = await commander.call('GET', `/v1/incidents/${id}/alerts?state=${state}&limit=200`);
  ok(result, 200, 'list alerts');
  return result.data.items;
};
const alertById = async (alertId) => (await alerts('all')).find((a) => a.alertId === alertId);
const findAlert = (what, predicate, timeoutMs = 20_000, state = 'all') =>
  waitFor(what, async () => (await alerts(state)).find(predicate), timeoutMs);
const commStatusOf = async (participationId) => {
  const result = await commander.call('GET', `/v1/c2/incidents/${incidentId}/telemetry-snapshot`);
  ok(result, 200, 'telemetry snapshot');
  return result.data.participants.find((p) => p.participationId === participationId)?.commStatus;
};

/** A priority event of a simulated participation, sent to `telemetry` (ICD-001 section 3). A new participation may not be known there yet. */
async function priorityEvent(participationId, type, payload) {
  const event = {
    eventId: randomUUID(),
    participationId,
    sourceId: `e2e-s7-${participationId}`,
    sourceType: 'simulator',
    type,
    deviceTime: new Date().toISOString(),
    position: { ...POINT, horizontalAccuracyM: 8 },
    ...(payload === undefined ? {} : { payload }),
  };
  const sentAt = Date.now();
  const sent = await waitFor(
    `telemetry knows participation ${participationId}`,
    async () => {
      const result = await simulator('POST', '/v1/telemetry/priority-events', event);
      return result.status === 404 ? undefined : result;
    },
    30_000,
  );
  ok(sent, 202, `priority event ${type}`);
  return { eventId: event.eventId, sentAt, receivedAt: sent.data.receivedAt };
}

/** Raises a priority event and waits for its alert on both C2 connections. */
async function raise(index, type, payload) {
  const event = await priorityEvent(people[index].participationId, type, payload);
  const matches = (a) => a.sourceEventId === event.eventId && a.state === 'open';
  const onCommander = await liveAlert(hubs.commander, `${type} at the commander`, matches);
  const onOperator = await liveAlert(hubs.operator, `${type} at the operator`, matches);
  const alert = onCommander.data;
  assert.equal(onOperator.data.alertId, alert.alertId);
  assert.equal(alert.type, type);
  assert.equal(alert.participationId, people[index].participationId);
  raisedAlerts.add(alert.alertId);
  const latencyMs =
    Math.max(onCommander.receivedAtLocal, onOperator.receivedAtLocal) - event.sentAt;
  return { ...event, alert, latencyMs };
}

const command = async (caller, alertId, path, body = {}) => {
  const alert = await alertById(alertId);
  assert.ok(alert, `alert ${alertId} is listed`);
  return caller.call('POST', `/v1/alerts/${alertId}/${path}`, {
    ...body,
    expectedVersion: alert.version,
  });
};

/** The whole downlink queue of a participation, read without acknowledging anything. */
async function downlink(participationId) {
  const result = await simulator(
    'GET',
    `/v1/telemetry/downlink?participationId=${participationId}&afterSeq=0`,
  );
  ok(result, 200, 'pull the downlink');
  return result.data.messages;
}
const downlinkMessage = (participationId, what, predicate, timeoutMs = 20_000) =>
  waitFor(what, async () => (await downlink(participationId)).find(predicate), timeoutMs, 500);

const searcherStatus = async (index) =>
  (await getRun(runId)).searchers.find((s) => s.participationId === people[index].participationId);

async function silence(index) {
  await pauseSearcher(runId, people[index].participationId);
  silent[index] = Date.now();
}
const waitForT2 = async (index) => {
  const left = silent[index] + T2_MS - Date.now();
  if (left > 0) {
    log(index, `waiting ${Math.ceil(left / 1000)} s for T2`);
    await sleep(left);
  }
};

async function openIncident(name) {
  const opened = await waitFor(
    'the commander role reaches operations',
    async () => {
      const result = await commander.call('POST', '/v1/incidents', {
        name: `${name} ${Date.now().toString(36)}`,
        mode: 'exercise',
        primaryReferencePoint: POINT,
      });
      return result.status === 403 ? undefined : result;
    },
    30_000,
  );
  ok(opened, 201, 'open incident');
  return opened.data.incidentId;
}

/** A simulated participation outside the run, scanning, driven by the test. */
async function ownParticipation(incident, displayName) {
  const created = await simulator('POST', `/v1/incidents/${incident}/simulated-participations`, {
    displayName,
    requestId: randomUUID(),
    trustLevel: 'trained',
  });
  ok(created, 201, 'create simulated participation');
  ok(
    await simulator('POST', `/v1/participations/${created.data.participationId}/state`, {
      targetState: 'scanning',
      expectedVersion: created.data.version,
    }),
    200,
    'start scanning',
  );
  return created.data.participationId;
}

async function teamWithLeader(name, leaderIndex) {
  const created = await commander.call('POST', `/v1/incidents/${incidentId}/teams`, {
    name,
    requestId: randomUUID(),
  });
  ok(created, 201, `team ${name}`);
  const led = await commander.call('PUT', `/v1/teams/${created.data.teamId}/leader`, {
    participationId: people[leaderIndex].participationId,
    expectedVersion: created.data.version,
  });
  ok(led, 200, `leader of ${name}`);
  return led.data;
}

async function moveToTeam(participationId, teamId) {
  const person = (await snapshot()).participants.find((p) => p.participationId === participationId);
  ok(
    await commander.call('PUT', `/v1/participations/${participationId}/team`, {
      teamId,
      expectedVersion: person.version,
    }),
    200,
    'move to team',
  );
}

describe('Sprint 7 demo flow: alerts and priority channel', () => {
  before(async () => {
    commander = await user('incident-commander', 'commander7');
    operator = await user('c2-operator', 'operator7');
    incidentId = await openIncident('Sprint 7 E2E');
    await waitFor(
      'the operator role reaches operations',
      async () =>
        (await operator.call('GET', `/v1/c2/incidents/${incidentId}/operations-snapshot`))
          .status === 200,
      30_000,
    );
    hubs.commander = await c2Hub(await commander.token(), incidentId);
    hubs.operator = await c2Hub(await operator.token(), incidentId);

    // Persona names are made unique per test run: the simulator names a searcher's source after its persona, so a second run of the same names on
    // one stack would have its reports dropped as duplicates (asserted by its own test below).
    const tag = Date.now().toString(36);
    const run = await startRun({
      ...scenario,
      personas: scenario.personas.map((p) => ({ ...p, name: `${p.name} ${tag}` })),
      incidentId,
      // The scripted steps of the scenario are replaced: the test sends the events itself. The battery drain of step 11 stays with the simulator.
      field: {
        ...scenario.field,
        reportAfterSec: 20,
        steps: scenario.field.steps
          .filter((s) => s.action === 'battery-drain')
          .map((s) => ({
            ...s,
            afterSec: 15,
          })),
      },
    });
    runId = run.runId;
    const participants = await waitFor(
      'twelve participants',
      async () => {
        const s = await snapshot();
        return s.participants.length === 12 ? s.participants : undefined;
      },
      60_000,
    );
    for (const p of participants) people[Number(p.displayName.slice(-3))] = p;
    assert.match(people[1].displayName, /^Cmdr Dana/);
    assert.deepEqual(people[1].appointments, ['incident-commander']);
    assert.match(people[4].displayName, /^Noam/);
    // Telemetry has the participations once their positions show.
    await waitFor(
      'every searcher uploads',
      async () => (await getRun(runId)).searchers.every((s) => s.uploaded > 0),
      60_000,
      1000,
    );

    await silence(10); // step 10
    alpha = await teamWithLeader('Alpha', 2);
    bravo = await teamWithLeader('Bravo', 3);
    await moveToTeam(people[4].participationId, alpha.teamId); // Noam
    await moveToTeam(people[5].participationId, alpha.teamId);
    await moveToTeam(people[6].participationId, bravo.teamId);
    extra = await ownParticipation(incidentId, 'e2e-bravo-member');
    await moveToTeam(extra, bravo.teamId);
  });

  after(async () => {
    for (const connection of connections) await connection.stop().catch(() => undefined);
    if (runId) await stopRun(runId).catch(() => undefined);
    for (const id of [incidentId, secondIncidentId].filter(Boolean)) {
      await closeExerciseIncident(commander.call, id, 'Sprint 7 end-to-end test finished').catch(
        (error) => console.log(`  closing incident ${id} failed: ${error.message}`),
      );
    }
  });

  it('step 2: a scenario with named personas can be started again on the same stack and its reports are stored', async () => {
    const incident = await openIncident('Sprint 7 E2E repeat');
    const request = {
      incidentId: incident,
      seed: 7,
      area: scenario.area,
      personas: [{ name: `repeat-${Date.now().toString(36)}`, trustLevel: 'trained', count: 1 }],
    };
    /** A run of one searcher; waits for its position, then keeps it going until it has sampled `reports` reports. */
    const positionOfARun = async (reports) => {
      const { runId: id } = await startRun(request);
      try {
        const [searcher] = (await getRun(id)).searchers;
        await waitFor(
          'the position of the searcher in the telemetry snapshot',
          async () => {
            const result = await commander.call(
              'GET',
              `/v1/c2/incidents/${incident}/telemetry-snapshot`,
            );
            return result.data?.participants?.find(
              (p) => p.participationId === searcher.participationId && p.position,
            );
          },
          20_000,
          1000,
        );
        await waitFor(
          `${reports} reports sampled`,
          async () => (await getRun(id)).searchers[0].nextSeq >= reports,
          90_000,
          1000,
        );
      } finally {
        await stopRun(id);
      }
    };
    try {
      // The first run samples 25 reports (50 s). A second run whose reports are taken for duplicates of them then shows no position for as long.
      await positionOfARun(25);
      await positionOfARun(0);
    } finally {
      await closeExerciseIncident(commander.call, incident, 'Sprint 7 end-to-end test finished');
    }
  });

  let noam;

  it('step 3: SOS reaches both C2 users within 5 s, marks the sender In distress, and copies the Team Leader', async () => {
    noam = await raise(4, 'sos', { text: 'demo.sos' });
    assert.equal(noam.alert.level, 'critical');
    assert.equal(noam.alert.position.lat, POINT.lat);
    assert.equal(noam.alert.text, 'demo.sos');
    assert.ok(noam.latencyMs <= TAKEOVER_MS, `both browsers had the alert in ${noam.latencyMs} ms`);
    const inDistress = (await snapshot()).alerts.filter(
      (a) => a.type === 'sos' && a.state === 'open',
    );
    assert.deepEqual(
      inDistress.map((a) => a.participationId),
      [people[4].participationId],
    );

    const copy = await downlinkMessage(
      people[2].participationId,
      "the alert copy for Alpha's leader",
      (m) => m.type === 'alert' && m.payload.alertId === noam.alert.alertId,
    );
    assert.equal(copy.payload.type, 'sos');
    assert.equal(copy.payload.level, 'critical');
    assert.equal(copy.payload.concernsParticipationId, people[4].participationId);
    // ADR-0025 rule 13: no copy to the sender, none to another team's leader or to a plain member.
    for (const index of [4, 3, 5]) {
      const messages = await downlink(people[index].participationId);
      assert.ok(!messages.some((m) => m.type === 'alert'), `searcher ${index} has no alert copy`);
    }
    await waitFor(
      "the simulator log of Alpha's leader shows the alert message",
      async () => (await searcherStatus(2)).downlink?.alert >= 1,
      20_000,
      1000,
    );
    log(3, `SOS on both C2 connections in ${noam.latencyMs} ms; the leader got the copy`);
  });

  it('step 4: the operator acknowledges; the commander sees who; the searcher stays In distress', async () => {
    const operatorId = decode(await operator.token()).sub;
    const acknowledged = await command(operator, noam.alert.alertId, 'acknowledge');
    ok(acknowledged, 200, 'acknowledge');
    const seen = await liveAlert(
      hubs.commander,
      'the acknowledgement at the commander',
      (a) => a.alertId === noam.alert.alertId && a.acknowledgement,
      TAKEOVER_MS,
    );
    assert.equal(seen.data.acknowledgement.by, operatorId);
    assert.ok(seen.data.acknowledgement.at);
    assert.equal(seen.data.state, 'open', 'acknowledging does not resolve (FR-802 AC 3)');
    const again = await command(commander, noam.alert.alertId, 'acknowledge');
    ok(again, 409, 'second acknowledgement');
    assert.equal(again.reasonCode, 'alert.already-acknowledged');
  });

  it('step 5: resolving the SOS needs a note; then the ring goes and the sender is told', async () => {
    const withoutNote = await command(commander, noam.alert.alertId, 'resolve-sos');
    assert.ok(
      withoutNote.status === 400 || withoutNote.status === 422,
      `a resolution without a note is refused (FR-808 AC 2): ${withoutNote.status}`,
    );
    assert.equal((await alertById(noam.alert.alertId)).state, 'open');
    ok(
      await command(commander, noam.alert.alertId, 'resolve-sos', { note: 'Found and escorted' }),
      200,
      'resolve SOS',
    );
    for (const hub of [hubs.commander, hubs.operator]) {
      const resolved = await liveAlert(
        hub,
        'the resolution on a C2 connection',
        (a) => a.alertId === noam.alert.alertId && a.state === 'resolved',
      );
      assert.equal(resolved.data.resolution.cause, 'resolved');
      assert.equal(resolved.data.resolution.note, 'Found and escorted');
    }
    assert.ok(
      !(await alerts('open')).some(
        (a) => a.type === 'sos' && a.participationId === people[4].participationId,
      ),
      'Noam is no longer In distress',
    );
    const message = await downlinkMessage(
      people[4].participationId,
      'priority-event-resolved for Noam',
      (m) => m.type === 'priority-event-resolved' && m.payload.eventId === noam.eventId,
    );
    assert.equal(message.payload.eventType, 'sos');
    assert.equal(message.payload.cause, 'resolved');
    await waitFor(
      "Noam's simulator log shows priority-event-resolved",
      async () => (await searcherStatus(4)).downlink?.['priority-event-resolved'] >= 1,
      20_000,
      1000,
    );
    await silence(2); // step 12: Alpha's leader goes silent from here
  });

  it('step 6: three Critical alerts within one second are all presented, in order, each needing acknowledgement', async () => {
    const raised = await Promise.all([5, 6, 7].map((index) => raise(index, 'sos')));
    const sent = raised.map((r) => r.sentAt);
    assert.ok(Math.max(...sent) - Math.min(...sent) < 1000);
    const ids = raised.map((r) => r.alert.alertId);
    assert.equal(new Set(ids).size, 3);

    const queue = (await snapshot()).alerts.filter((a) => ids.includes(a.alertId));
    assert.equal(queue.length, 3);
    assert.ok(queue.every((a) => a.state === 'open' && !a.acknowledgement && a.raisedAt));

    const unacknowledged = async () =>
      (await snapshot()).alerts.filter((a) => ids.includes(a.alertId) && !a.acknowledgement).length;
    const ordered = [...queue].sort((a, b) => a.raisedAt.localeCompare(b.raisedAt));
    for (const [done, alert] of ordered.entries()) {
      ok(await command(operator, alert.alertId, 'acknowledge'), 200, 'acknowledge');
      assert.equal(await unacknowledged(), 2 - done, 'one acknowledgement is for one alert only');
    }
    for (const id of ids)
      ok(await command(commander, id, 'resolve-sos', { note: 'Exercise' }), 200, 'resolve SOS');
  });

  it('step 7: Subject found is hidden without the capability, verified by the commander, and leaves the subject open', async () => {
    const subject = await commander.call('POST', `/v1/incidents/${incidentId}/subjects`, {
      displayLabel: 'Subject A',
      requestId: randomUUID(),
    });
    ok(subject, 201, 'add subject');

    // The only kind of caller with `c2.view` but without `alerts.subjectfound.receive`: the simulator client (Exercise scope, bundle
    // `simulator-client`). It must be able to see the incident's other alerts, so that not seeing this one means something.
    const restrictedToken = await simulatorTokens.getToken();
    const restricted = { call: (m, p, b) => apiAs(restrictedToken, m, p, b) };
    let restrictedHub;
    let restrictedHubRefusal;
    try {
      restrictedHub = await c2Hub(restrictedToken, incidentId);
    } catch (error) {
      restrictedHubRefusal = error.message;
    }

    subjectFoundText = `demo.subject-found-${randomUUID()}`;
    const found = await raise(8, 'subject-found', { text: subjectFoundText });
    const id = found.alert.alertId;
    assert.equal(found.alert.level, 'critical');
    assert.equal(found.alert.hasReportText, true);
    assert.equal(found.alert.text, undefined);
    assert.ok(!JSON.stringify(hubs.commander.messages).includes(subjectFoundText));
    const report = await commander.call('GET', `/v1/alerts/${id}/report-text`);
    ok(report, 200, 'report text');
    assert.equal(report.data.text, subjectFoundText);

    // A control alert after it: once the restricted connection has this one, it would also have had the subject-found alert.
    const control = await raise(8, 'critical-finding', { text: 'demo.control' });
    const restrictedSnapshot = await waitFor(
      'the control alert in the restricted snapshot',
      async () => {
        const s = await snapshot(incidentId, restricted);
        return s.alerts.some((a) => a.alertId === control.alert.alertId) ? s : undefined;
      },
      20_000,
    );
    assert.ok(!restrictedSnapshot.alerts.some((a) => a.alertId === id), 'not in the snapshot');
    const list = await restricted.call(
      'GET',
      `/v1/incidents/${incidentId}/alerts?state=all&limit=200`,
    );
    ok(list, 200, 'restricted list');
    assert.ok(list.data.items.some((a) => a.alertId === control.alert.alertId));
    assert.ok(!list.data.items.some((a) => a.type === 'subject-found'), 'not in the list');
    const refusedText = await restricted.call('GET', `/v1/alerts/${id}/report-text`);
    assert.ok([403, 404].includes(refusedText.status), `report text: ${refusedText.status}`);
    if (restrictedHub) {
      await liveAlert(
        restrictedHub,
        'the control alert on the restricted connection',
        (a) => a.alertId === control.alert.alertId,
      );
      assert.ok(!restrictedHub.messages.some((m) => m.data?.alertId === id), 'not on the hub');
      log(7, 'the restricted hub connection received the control alert and no subject-found');
    } else {
      // Without `c2.view` for every incident the hub refuses the connection: then nothing can leak through it.
      assert.match(restrictedHubRefusal, /capability|403|Unauthorized|Forbidden/i);
      log(7, `the hub refuses the restricted caller: ${restrictedHubRefusal}`);
    }

    const noReason = await command(commander, id, 'verification', { decision: 'rejected' });
    ok(noReason, 422, 'reject without a reason');
    assert.equal(noReason.reasonCode, 'alert.reason-required');
    ok(
      await command(commander, id, 'verification', { decision: 'verified' }),
      200,
      'verify the report',
    );
    const resolved = await alertById(id);
    assert.equal(resolved.state, 'resolved');
    assert.equal(resolved.resolution.cause, 'verified');
    const subjects = await commander.call('GET', `/v1/incidents/${incidentId}/subjects`);
    ok(subjects, 200, 'subjects');
    assert.ok(
      subjects.data.items.every((s) => !s.resolution),
      'the C2 prompts for FR-210; verification does not resolve the subject (FR-809 AC 2)',
    );
    ok(await command(commander, control.alert.alertId, 'handle'), 200, 'handle the control');
  });

  it('step 8: a Critical finding is an open alert with a position until marked handled', async () => {
    const finding = await raise(9, 'critical-finding', { text: 'demo.critical-finding' });
    assert.equal(finding.alert.level, 'critical');
    assert.equal(finding.alert.position.lon, POINT.lon);
    assert.equal(finding.alert.text, 'demo.critical-finding');
    ok(await command(operator, finding.alert.alertId, 'handle'), 200, 'mark handled');
    const handled = await liveAlert(
      hubs.commander,
      'the finding is removed at the commander',
      (a) => a.alertId === finding.alert.alertId && a.state === 'resolved',
    );
    assert.equal(handled.data.resolution.cause, 'handled');
    assert.equal(handled.data.resolution.by, decode(await operator.token()).sub);
    assert.ok(!(await alerts('open')).some((a) => a.alertId === finding.alert.alertId));
  });

  it('step 9: a false-alarm cancel resolves the own SOS only and clears In distress', async () => {
    const sos = await raise(8, 'sos');
    const other = await raise(9, 'sos');
    // Negative: another participant cannot cancel it (FR-807).
    await priorityEvent(people[9].participationId, 'false-alarm-cancel', {
      cancelsEventId: sos.eventId,
    });
    // Its own cancel is processed after the foreign one; once that shows, the foreign one had its turn.
    await priorityEvent(people[9].participationId, 'false-alarm-cancel', {
      cancelsEventId: other.eventId,
    });
    await findAlert(
      'the own cancel of searcher 9',
      (a) => a.alertId === other.alert.alertId && a.state === 'resolved',
    );
    assert.equal((await alertById(sos.alert.alertId)).state, 'open');

    await priorityEvent(people[8].participationId, 'false-alarm-cancel', {
      cancelsEventId: sos.eventId,
    });
    const cancelled = await liveAlert(
      hubs.commander,
      'the false alarm at the commander',
      (a) => a.alertId === sos.alert.alertId && a.state === 'resolved',
    );
    assert.equal(cancelled.data.resolution.cause, 'false-alarm');
    assert.ok(!(await alerts('open')).some((a) => a.type === 'sos'), 'nobody is In distress');
  });

  it('step 13: task accepted, outcome reported, and check-out appear as Info notifications', async () => {
    const task = await commander.call('POST', `/v1/incidents/${incidentId}/tasks`, {
      name: 'Info toast task',
      type: 'area-scan',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [35.212, 31.767],
            [35.215, 31.767],
            [35.215, 31.769],
            [35.212, 31.769],
            [35.212, 31.767],
          ],
        ],
      },
      requestId: randomUUID(),
    });
    ok(task, 201, 'create task');
    ok(
      await commander.call('POST', `/v1/tasks/${task.data.taskId}/assignments`, {
        assignee: { kind: 'participation', id: people[9].participationId },
        expectedVersion: task.data.version,
      }),
      200,
      'assign',
    );
    const info = async (what, predicate) => {
      const message = await liveAlert(hubs.commander, what, predicate, 90_000);
      assert.equal(message.data.level, 'info');
      assert.equal(message.data.state, 'resolved', 'Info needs no action (FR-804)');
      raisedAlerts.add(message.data.alertId);
      return message.data;
    };
    await info(
      'assignment-accepted',
      (a) => a.type === 'assignment-accepted' && a.participationId === people[9].participationId,
    );
    await info(
      'task-outcome-reported',
      (a) => a.type === 'task-outcome-reported' && a.participationId === people[9].participationId,
    );
    await priorityEvent(people[8].participationId, 'check-out', {});
    await info(
      'participant-checked-out',
      (a) =>
        a.type === 'participant-checked-out' && a.participationId === people[8].participationId,
    );
  });

  it('step 14: a template broadcast to Bravo goes pending, delivered, acknowledged', async () => {
    const sent = await commander.call('POST', `/v1/incidents/${incidentId}/broadcasts`, {
      scope: { kind: 'team', teamId: bravo.teamId },
      templateCode: 'return-to-assembly-point',
      text: 'Return to the assembly point',
      requestId: randomUUID(),
    });
    ok(sent, 201, 'send broadcast');
    const { broadcastId } = sent.data;
    const expected = [people[3].participationId, people[6].participationId, extra].sort();
    assert.deepEqual(sent.data.recipients.map((r) => r.participationId).sort(), expected);
    assert.ok(sent.data.recipients.every((r) => r.status === 'pending'));

    const recipient = async (participationId) => {
      const list = await commander.call('GET', `/v1/incidents/${incidentId}/broadcasts`);
      ok(list, 200, 'broadcasts');
      return list.data.items
        .find((b) => b.broadcastId === broadcastId)
        .recipients.find((r) => r.participationId === participationId);
    };
    const reaches = (participationId, status) =>
      waitFor(
        `${status} on the C2 hub`,
        () =>
          hubs.commander.messages.find(
            (m) =>
              m.type === 'broadcast.upserted.v1' &&
              m.data.broadcastId === broadcastId &&
              m.data.recipients.some(
                (r) => r.participationId === participationId && r.status === status,
              ),
          ),
        30_000,
        100,
      );

    const message = await downlinkMessage(
      extra,
      'the broadcast in the downlink',
      (m) => m.type === 'critical-broadcast' && m.payload.broadcastId === broadcastId,
    );
    assert.equal(message.requiresAck, true);
    assert.equal(message.payload.templateCode, 'return-to-assembly-point');
    assert.equal((await recipient(extra)).status, 'pending', 'a pull is not a delivery');
    const ack = (userAcknowledgedMessageIds) =>
      simulator('POST', '/v1/telemetry/downlink/ack', {
        participationId: extra,
        throughSeq: message.recipientSeq,
        userAcknowledgedMessageIds,
      });
    ok(await ack(), 204, 'acknowledge delivery');
    await reaches(extra, 'delivered');
    assert.ok((await recipient(extra)).deliveredAt);
    ok(await ack([message.messageId]), 204, 'acknowledge as read');
    await reaches(extra, 'acknowledged');
    for (const index of [3, 6]) await reaches(people[index].participationId, 'acknowledged');
    assert.ok((await recipient(extra)).acknowledgedAt);
    const others = await downlink(people[4].participationId);
    assert.ok(!others.some((m) => m.payload?.broadcastId === broadcastId), 'Alpha got nothing');
  });

  it('step 15: an SOS in a second incident shows "1" to a C2 user of the first', async () => {
    secondIncidentId = await openIncident('Sprint 7 E2E second');
    const participationId = await ownParticipation(secondIncidentId, 'e2e-second-incident');
    const hintsBefore = hubs.operator.messages.filter(
      (m) => m.type === 'alerts.summary-changed.v1',
    ).length;
    const event = await priorityEvent(participationId, 'sos');
    await waitFor(
      'the summary hint on a connection subscribed to the first incident',
      () =>
        hubs.operator.messages.filter((m) => m.type === 'alerts.summary-changed.v1').length >
        hintsBefore,
      TAKEOVER_MS,
      100,
    );
    const indicator = async () => {
      const result = await operator.call('GET', '/v1/c2/alerts/summary');
      ok(result, 200, 'alerts summary');
      return result.data.items.find((i) => i.incidentId === secondIncidentId);
    };
    const item = await waitFor('the second incident in the summary', indicator, 20_000);
    assert.equal(item.unacknowledgedCritical, 1);
    assert.ok(
      !(await alerts('all')).some((a) => a.sourceEventId === event.eventId),
      'the alert belongs to the second incident only',
    );
    // Switching incidents: the second incident's snapshot has the alert; acknowledging it clears the indicator.
    const there = (await snapshot(secondIncidentId, operator)).alerts.find(
      (a) => a.sourceEventId === event.eventId,
    );
    assert.ok(there);
    ok(
      await operator.call('POST', `/v1/alerts/${there.alertId}/acknowledge`, {
        expectedVersion: there.version,
      }),
      200,
      'acknowledge',
    );
    await waitFor('the indicator clears', async () => !(await indicator()), 20_000);
  });

  let lostContact;

  it('step 10: a silent searcher shows No comms, then a Lost contact Warning that clears by itself', async () => {
    const { participationId } = people[10];
    assert.equal(
      await commStatusOf(participationId),
      silent[10] + T2_MS > Date.now() ? 'no-comms' : 'lost-contact',
    );
    await waitForT2(10);
    const warning = await findAlert(
      'the Lost contact warning',
      (a) => a.type === 'lost-contact' && a.participationId === participationId,
      60_000,
      'open',
    );
    assert.equal(warning.level, 'warning');
    assert.ok(warning.data.lastDataReceivedAt);
    assert.equal(typeof warning.data.hasPhone, 'boolean');
    lostContact = warning;
    assert.ok(Date.parse(warning.raisedAt) - silent[10] >= T2_MS - 30_000, 'not before T2');
    assert.equal(await commStatusOf(participationId), 'lost-contact');
    raisedAlerts.add(warning.alertId);

    await resumeSearcher(runId, participationId);
    const cleared = await liveAlert(
      hubs.commander,
      'the warning clears when the searcher reports again',
      (a) => a.alertId === warning.alertId && a.state === 'resolved',
      60_000,
    );
    assert.equal(cleared.data.resolution.cause, 'auto-cleared');
    assert.equal(cleared.data.resolution.by, undefined);
    assert.equal(await commStatusOf(participationId), 'ok');
  });

  // Its own test, so that a missing position does not hide the rest of step 10.
  it('step 10: the Lost contact Warning carries the last known position (FR-511 AC 2)', () => {
    assert.ok(lostContact, 'the warning of step 10 was raised');
    assert.equal(lostContact.position?.lat !== undefined, true, 'the alert has a position');
    assert.equal(lostContact.position?.lon !== undefined, true, 'the alert has a position');
  });

  it('step 11: a drained battery gives Battery critical, then Probably battery depleted, not Lost contact', async () => {
    const { participationId } = people[12];
    const mine = (type) => (a) => a.type === type && a.participationId === participationId;
    const critical = await findAlert('battery-critical', mine('battery-critical'), 180_000);
    assert.equal(critical.level, 'warning');
    raisedAlerts.add(critical.alertId);
    await waitFor(
      'the drained searcher goes silent',
      async () => (await searcherStatus(12)).state === 'paused',
      180_000,
      1000,
    );
    const depleted = await findAlert(
      'probably-battery-depleted (or the warning that replaced it)',
      (a) =>
        (a.type === 'probably-battery-depleted' || a.type === 'lost-contact') &&
        a.participationId === participationId,
      T2_MS + 90_000,
    );
    assert.equal(depleted.type, 'probably-battery-depleted', 'FR-511 AC 3');
    assert.equal(depleted.level, 'warning');
    assert.equal(await commStatusOf(participationId), 'probably-battery-depleted');
    assert.ok(!(await alerts('all')).some(mine('lost-contact')), 'no Lost contact for it');
    raisedAlerts.add(depleted.alertId);
    await resumeSearcher(runId, participationId); // charged: it is back for the end of the search
  });

  it("step 12: Alpha's silent leader raises Team without a leader; supervision by C2 resolves it", async () => {
    await waitForT2(2);
    const warning = await findAlert(
      'team-without-leader',
      (a) => a.type === 'team-without-leader' && a.teamId === alpha.teamId,
      60_000,
      'open',
    );
    assert.equal(warning.level, 'warning');
    assert.equal(warning.data.cause, 'lost-contact');
    raisedAlerts.add(warning.alertId);
    const team = (await snapshot()).teams.find((t) => t.teamId === alpha.teamId);
    ok(
      await commander.call('PATCH', `/v1/teams/${alpha.teamId}`, {
        supervisionMode: 'c2',
        expectedVersion: team.version,
      }),
      200,
      'supervised by C2',
    );
    await findAlert(
      'the warning is resolved (FR-314 AC 4)',
      (a) => a.alertId === warning.alertId && a.state === 'resolved',
    );
    await resumeSearcher(runId, people[2].participationId);
  });

  it('step 16: ending the search sends "Search ended" to every searcher; all acknowledge; the log shows every step', async () => {
    const terminal = ['checked-out', 'removed', 'rejected'];
    const expected = (await snapshot()).participants
      .filter((p) => !terminal.includes(p.state) && p.state !== 'pending-approval')
      .map((p) => p.participationId)
      .sort();
    assert.equal(expected.length, 12, '11 of the run (one checked out) and the one of the test');
    const incident = await commander.call('GET', `/v1/incidents/${incidentId}`);
    ok(incident, 200, 'incident');
    ok(
      await commander.call('POST', `/v1/incidents/${incidentId}/end-search`, {
        expectedVersion: incident.data.incident.version,
      }),
      200,
      'end search',
    );
    const ended = async () => {
      const list = await commander.call('GET', `/v1/incidents/${incidentId}/broadcasts`);
      ok(list, 200, 'broadcasts');
      return list.data.items.find((b) => b.templateCode === 'search-ended-return');
    };
    const broadcast = await waitFor('the end-search broadcast', ended, 20_000);
    assert.equal(broadcast.createdBy, 'system');
    assert.equal(broadcast.scope.kind, 'all');
    assert.equal(broadcast.text, 'search-ended-return', 'no incident details (FR-211 AC 2)');
    assert.deepEqual(broadcast.recipients.map((r) => r.participationId).sort(), expected);

    const message = await downlinkMessage(
      extra,
      'the end-search broadcast in the downlink',
      (m) => m.type === 'critical-broadcast' && m.payload.broadcastId === broadcast.broadcastId,
    );
    ok(
      await simulator('POST', '/v1/telemetry/downlink/ack', {
        participationId: extra,
        throughSeq: message.recipientSeq,
        userAcknowledgedMessageIds: [message.messageId],
      }),
      204,
      'acknowledge',
    );
    await waitFor(
      'every searcher acknowledged "Search ended"',
      async () => (await ended()).recipients.every((r) => r.status === 'acknowledged'),
      60_000,
      1000,
    );

    const entries = [];
    let beforeSeq;
    do {
      const page = await commander.call(
        'GET',
        `/v1/incidents/${incidentId}/log?limit=200${beforeSeq ? `&beforeSeq=${beforeSeq}` : ''}`,
      );
      ok(page, 200, 'event log');
      entries.push(...page.data.items);
      beforeSeq = page.data.nextBeforeSeq;
    } while (beforeSeq);
    const types = new Set(entries.map((e) => e.type));
    for (const type of [
      'alert-raised',
      'alert-acknowledged',
      'alert-resolved',
      'broadcast-sent',
      'team-created',
      'team-leader-appointed',
      'team-changed',
      'task-created',
      'task-assigned',
      'assignment-answered',
      'assignment-outcome-reported',
      'search-ended',
    ]) {
      assert.ok(types.has(type), `the log has an entry of type ${type}`);
    }
    const logged = new Set(
      entries.filter((e) => e.type === 'alert-raised').map((e) => e.data.alertId),
    );
    const missing = [...raisedAlerts].filter((id) => !logged.has(id));
    assert.deepEqual(missing, [], 'every raised alert is in the log (FR-801 AC 2)');
    assert.ok(!JSON.stringify(entries).includes(subjectFoundText), 'no Sensitive text in the log');
    log(16, `${expected.length} recipients acknowledged; ${entries.length} log entries`);
  });
});
