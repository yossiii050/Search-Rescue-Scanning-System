// End-to-end test of Sprint 11 (S11-06) on the Compose stack, at the API level, with real Keycloak users through the edge gateway:
//  (a) FR-404 (S11-03): the team's assignment is answered by its Team Leader and by nobody else; an individual's by the individual;
//  (b) FR-316, NFR-401 (S11-04): the leader's roster shows the own members with state, communication status, distress, position
//      with accuracy and device time, and is refused to everyone else;
//  (c) FR-305 AC 4, FR-316 AC 2 (S11-05): pending Casual requests are listed to the leader, approved into the team or rejected;
//  (d) FR-112 AC 2: the leader's commands end with the appointment.
// The `it` blocks build on each other and run in order. The `lost-contact` state is out of scope (it needs minutes of silence).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { apiAs, passwordGrant, provisionUser, seededAdmin } from '@sar/demo/auth';
import { sleep, waitFor } from '@sar/demo/client';

const unique = Date.now().toString(36);
const LAT = 31.7683;
const LON = 35.2137;

const ok = (result, status, what) =>
  assert.equal(result.status, status, `${what}: ${result.status} ${result.reasonCode ?? ''}`);
const refused = (result, status, reasonCode, what) =>
  assert.deepEqual([result.status, result.reasonCode], [status, reasonCode], what);

/** The edge allows 30 sign-ins per minute, and the suites before this one in the same stack use some of them. */
async function waitingOutSignInLimit(action) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await action();
    } catch (error) {
      if (attempt >= 5 || !/answered 429/.test(error.message)) throw error;
      await sleep(15_000);
    }
  }
}

/** A registered user with one token for the whole run (the run is far shorter than the token lifetime of a sign-in loop). */
async function createUser(role, label) {
  const user = await waitingOutSignInLimit(() => provisionUser(role, label));
  const token = await waitingOutSignInLimit(() => user.token());
  return {
    ...user,
    displayName: `${label} ${user.username.slice(label.length + 1)}`,
    call: (method, path, body) => apiAs(token, method, path, body),
  };
}

async function setQualifications(adminToken, user, codes) {
  const profile = await apiAs(adminToken, 'GET', `/v1/users/${user.userId}`);
  ok(profile, 200, `read ${user.username}`);
  ok(
    await apiAs(adminToken, 'PUT', `/v1/users/${user.userId}/qualifications`, {
      codes,
      expectedVersion: profile.data.version,
    }),
    200,
    `qualifications of ${user.username}`,
  );
}

let c2; // incident commander
let leader; // tl-qualified, leads Alpha
let member; // trained, in Alpha
let other; // tl-qualified, leads Bravo: a leader of another team
let casualA;
let casualB;
let casualC;
let incidentId;
let alphaId;
let bravoId;

const snapshot = async () => {
  const result = await c2.call('GET', `/v1/c2/incidents/${incidentId}/operations-snapshot`);
  ok(result, 200, 'operations snapshot');
  return result.data;
};
const participantOf = async (user) =>
  (await snapshot()).participants.find((p) => p.participationId === user.participationId);
const taskOf = async (taskId) => (await snapshot()).tasks.find((t) => t.taskId === taskId);

const fieldPath = (user) => `/v1/field/participations/${user.participationId}`;
const viewOf = async (user) => {
  const result = await user.call('GET', fieldPath(user));
  ok(result, 200, `field view of ${user.username}`);
  return result.data;
};
/** `user` calls a leader endpoint under the participation `of` (its own unless the test tries another one's). */
const rosterAs = (user, of = user) => user.call('GET', `${fieldPath(of)}/roster`);
const joinListAs = (user, of = user) => user.call('GET', `${fieldPath(of)}/join-requests`);
const decideAs = (user, request, decision, body, of = user) =>
  user.call('POST', `${fieldPath(of)}/join-requests/${request.participationId}/${decision}`, body);

async function join(user) {
  const joined = await user.call('POST', `/v1/incidents/${incidentId}/participations`, {
    requestId: randomUUID(),
    dataNoticeAcceptedAt: new Date().toISOString(),
  });
  ok(joined, 201, `join of ${user.username}`);
  user.participationId = joined.data.participationId;
  return joined.data;
}

async function createTeam(name) {
  const created = await c2.call('POST', `/v1/incidents/${incidentId}/teams`, {
    name,
    requestId: randomUUID(),
  });
  ok(created, 201, `team ${name}`);
  return created.data;
}

async function appointLeader(teamId, user) {
  const team = (await snapshot()).teams.find((t) => t.teamId === teamId);
  const appointed = await c2.call('PUT', `/v1/teams/${teamId}/leader`, {
    participationId: user.participationId,
    expectedVersion: team.version,
  });
  ok(appointed, 200, `appoint ${user.username}`);
  assert.equal(appointed.data.leaderParticipationId, user.participationId);
}

async function moveToTeam(user, teamId) {
  const current = await participantOf(user);
  ok(
    await c2.call('PUT', `/v1/participations/${user.participationId}/team`, {
      teamId,
      expectedVersion: current.version,
    }),
    200,
    `move ${user.username}`,
  );
}

/** C2 creates an area task and offers it; returns the task with the offered assignment. */
async function offerTask(name, assignee) {
  const created = await c2.call('POST', `/v1/incidents/${incidentId}/tasks`, {
    name,
    type: 'area-scan',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [LON - 0.001, LAT - 0.001],
          [LON + 0.001, LAT - 0.001],
          [LON + 0.001, LAT + 0.001],
          [LON - 0.001, LAT + 0.001],
          [LON - 0.001, LAT - 0.001],
        ],
      ],
    },
    requestId: randomUUID(),
  });
  ok(created, 201, `task ${name}`);
  const assigned = await c2.call('POST', `/v1/tasks/${created.data.taskId}/assignments`, {
    assignee,
    expectedVersion: created.data.version,
  });
  ok(assigned, 200, `assign ${name}`);
  assert.equal(assigned.data.assignments[0].state, 'offered');
  return assigned.data;
}

const answerAs = (user, assignmentId, body) =>
  user.call('POST', `/v1/assignments/${assignmentId}/response`, body);

async function startScanning(user) {
  const { participation } = await viewOf(user);
  const changed = await user.call('POST', `/v1/participations/${user.participationId}/state`, {
    targetState: 'scanning',
    expectedVersion: participation.version,
  });
  ok(changed, 200, `${user.username} starts scanning`);
}

/** Sends one report; `telemetry` learns of the participation and of its scan from the bus, so it is retried until accepted. */
async function sendPosition(user, position) {
  user.seq ??= 0;
  return waitFor(
    `an accepted report of ${user.username}`,
    async () => {
      const deviceTime = new Date().toISOString();
      const result = await user.call('POST', '/v1/telemetry/batches', {
        batchId: randomUUID(),
        participationId: user.participationId,
        sourceId: `e2e-${user.userId}`,
        sourceType: 'phone',
        precisionClass: 'consumer-gnss',
        sentAt: deviceTime,
        reports: [{ seq: ++user.seq, deviceTime, ...position }],
      });
      // 404 is retryable for a short time (ICD-001 section 2.6); anything else but 200 is a failure.
      if (result.status === 404) return undefined;
      ok(result, 200, 'location batch');
      return result.data.acceptedCount === 1 ? deviceTime : undefined;
    },
    60_000,
    1000,
  );
}

/** The leader's roster once `condition` holds for the entry of `user`; the roster lags telemetry by the bus (ADR-0028). */
const rosterEntry = (user, what, condition) =>
  waitFor(
    `the roster to show ${what}`,
    async () => {
      const result = await rosterAs(leader);
      ok(result, 200, 'roster');
      const entry = result.data.items.find((m) => m.participationId === user.participationId);
      return entry && condition(entry) ? entry : undefined;
    },
    30_000,
    500,
  );

before(async () => {
  c2 = await createUser('incident-commander', 'e2e11-c2');
  leader = await createUser(null, 'e2e11-leader');
  member = await createUser(null, 'e2e11-member');
  other = await createUser(null, 'e2e11-other');
  casualA = await createUser(null, 'e2e11-casual-a');
  casualB = await createUser(null, 'e2e11-casual-b');
  casualC = await createUser(null, 'e2e11-casual-c');

  const grant = await waitingOutSignInLimit(async () => {
    const result = await passwordGrant(seededAdmin.username, seededAdmin.password);
    if (result.status !== 200) throw new Error(`admin login answered ${result.status}`);
    return result;
  });
  const adminToken = grant.body.access_token;
  await setQualifications(adminToken, leader, ['tl-qualified']);
  await setQualifications(adminToken, member, ['trained']);
  await setQualifications(adminToken, other, ['tl-qualified']);
  // `operations` learns roles and qualifications from identity events; no public read shows its copy before a join, and a join
  // cannot be repeated, so the propagation is waited out.
  await sleep(15_000);

  const opened = await c2.call('POST', '/v1/incidents', {
    name: `E2E Sprint 11 ${unique}`,
    mode: 'exercise',
    primaryReferencePoint: { lat: LAT, lon: LON },
  });
  ok(opened, 201, 'open incident');
  incidentId = opened.data.incidentId;
});

after(async () => {
  if (!incidentId) return;
  const current = (await c2.call('GET', `/v1/incidents/${incidentId}`)).data.incident;
  const ended = await c2.call('POST', `/v1/incidents/${incidentId}/end-search`, {
    expectedVersion: current.version,
  });
  await c2.call('POST', `/v1/incidents/${incidentId}/close`, {
    outcome: 'exercise',
    override: { reason: 'End of the end-to-end test' },
    expectedVersion: ended.data.version,
  });
});

describe('Sprint 11: the Team Leader from the field', () => {
  it('a leader and members join an exercise incident; C2 makes the teams and appoints the leaders', async () => {
    for (const user of [leader, other]) {
      const joined = await join(user);
      assert.deepEqual([joined.state, joined.trustLevel], ['joined', 'tl-qualified']);
    }
    const joined = await join(member);
    assert.deepEqual([joined.state, joined.trustLevel], ['joined', 'trained']);

    alphaId = (await createTeam('Alpha')).teamId;
    bravoId = (await createTeam('Bravo')).teamId;
    await moveToTeam(member, alphaId);
    await appointLeader(alphaId, leader);
    await appointLeader(bravoId, other);

    assert.equal((await viewOf(leader)).team.isLeader, true);
    const memberView = await viewOf(member);
    assert.deepEqual([memberView.team.teamId, memberView.team.isLeader], [alphaId, false]);
  });

  let alphaTaskId; // the task Alpha accepts; its members carry it until it ends (ADR-0029 rule 3)

  it('FR-404: a team task is offered and only its leader can accept it', async () => {
    const task = await offerTask('Alpha ridge', { kind: 'team', id: alphaId });
    alphaTaskId = task.taskId;
    const { assignmentId } = task.assignments[0];
    const offered = (await viewOf(leader)).assignment;
    assert.deepEqual(
      [offered.assignmentId, offered.state, offered.assigneeKind, offered.taskVersion],
      [assignmentId, 'offered', 'team', task.version],
    );
    const body = { accept: true, expectedVersion: offered.taskVersion };

    refused(await answerAs(member, assignmentId, body), 403, 'auth.capability-missing', 'member');
    refused(
      await answerAs(member, assignmentId, { ...body, accept: false }),
      403,
      'auth.capability-missing',
      'member rejects',
    );
    refused(
      await answerAs(other, assignmentId, body),
      403,
      'auth.capability-missing',
      'leader of another team',
    );
    refused(
      await answerAs(leader, assignmentId, { ...body, expectedVersion: task.version - 1 }),
      409,
      'concurrency.version-conflict',
      'stale version',
    );
    assert.equal((await taskOf(task.taskId)).assignments[0].state, 'offered', 'still unanswered');

    const accepted = await answerAs(leader, assignmentId, body);
    ok(accepted, 200, 'the leader accepts');
    assert.deepEqual(
      accepted.data.assignments.map((a) => [a.assignmentId, a.state]),
      [[assignmentId, 'accepted']],
    );
    assert.equal((await taskOf(task.taskId)).assignments[0].state, 'accepted', 'C2 sees it');
    assert.equal((await viewOf(member)).assignment.state, 'accepted', 'the member sees it');
    refused(
      await answerAs(leader, assignmentId, {
        accept: true,
        expectedVersion: accepted.data.version,
      }),
      422,
      'assignment.not-offered',
      'answered twice',
    );
    await waitFor(
      'the answer in the log',
      async () => {
        const log = await c2.call(
          'GET',
          `/v1/incidents/${incidentId}/log?type=assignment-answered`,
        );
        return log.data.items.length > 0;
      },
      15_000,
    );
  });

  it('FR-404 AC 2: a rejection with a reason returns the task to the queue', async () => {
    const task = await offerTask('Bravo valley', { kind: 'team', id: bravoId });
    const rejected = await answerAs(other, task.assignments[0].assignmentId, {
      accept: false,
      reason: 'Exercise: no lights',
      expectedVersion: task.version,
    });
    ok(rejected, 200, 'reject');
    const current = await taskOf(task.taskId);
    assert.deepEqual(
      [current.assignments[0].state, current.assignments[0].rejectReason],
      ['rejected', 'Exercise: no lights'],
    );
    assert.ok(current.queue, 'the task is back in the queue');
  });

  it('FR-404, FR-408: an individual answers for themselves; the leader may report the outcome but not answer', async () => {
    const task = await offerTask('Member trail', {
      kind: 'participation',
      id: member.participationId,
    });
    const { assignmentId } = task.assignments[0];
    const view = (await viewOf(member)).assignment;
    assert.deepEqual(
      [view.assignmentId, view.assigneeKind, view.state],
      [assignmentId, 'participation', 'offered'],
      'an offered assignment is shown before the accepted team one',
    );
    const body = { accept: true, expectedVersion: task.version };
    refused(
      await answerAs(leader, assignmentId, body),
      403,
      'auth.capability-missing',
      'the leader does not answer for a member',
    );
    const accepted = await answerAs(member, assignmentId, body);
    ok(accepted, 200, 'the member accepts');
    const reported = await leader.call('POST', `/v1/assignments/${assignmentId}/outcome`, {
      outcome: 'completed',
      expectedVersion: accepted.data.version,
    });
    ok(reported, 200, 'the leader reports the outcome');
    assert.equal(reported.data.assignments[0].state, 'reported');
  });

  it('FR-316, NFR-401: the roster shows the own members with their position, and only to the leader', async () => {
    await startScanning(leader);
    await startScanning(member);
    await sendPosition(leader, { lat: LAT, lon: LON, horizontalAccuracyM: 4 });
    const first = { lat: LAT + 0.0002, lon: LON + 0.0003, horizontalAccuracyM: 7 };
    const firstTime = await sendPosition(member, first);

    const entry = await rosterEntry(member, "the member's position", (m) => m.position);
    // FR-1004 (Sprint 16): the leader sees the member's phone number.
    const { phone, ...rest } = entry;
    assert.match(phone, /^\+97254\d{7}$/);
    assert.deepEqual(rest, {
      participationId: member.participationId,
      displayName: member.displayName,
      state: 'scanning',
      commStatus: 'ok',
      inDistress: false,
      batteryCritical: false,
      lowAccuracy: false,
      position: first,
      positionTime: firstTime,
      // Back on the team's task after the individual one was reported (ADR-0029).
      taskId: alphaTaskId,
    });
    const roster = await rosterAs(leader);
    assert.deepEqual(
      roster.data.items.map((m) => m.participationId),
      [member.participationId],
      'only the other members of the own team',
    );
    const bravo = await rosterAs(other);
    ok(bravo, 200, 'roster of Bravo');
    assert.deepEqual(bravo.data.items, [], 'Bravo sees nothing of Alpha');

    const second = { lat: LAT + 0.0004, lon: LON + 0.0005, horizontalAccuracyM: 12 };
    const secondTime = await sendPosition(member, second);
    const newer = await rosterEntry(
      member,
      'the newer position',
      (m) => m.positionTime === secondTime,
    );
    assert.deepEqual(newer.position, second);

    refused(await rosterAs(member), 404, 'participation.not-found', 'a member');
    refused(await rosterAs(member, leader), 404, 'participation.not-found', 'a member as leader');
    refused(await rosterAs(other, leader), 404, 'participation.not-found', 'another leader');
  });

  it('FR-316 AC 2: an SOS shows the member in distress until C2 resolves it', async () => {
    const eventId = randomUUID();
    ok(
      await member.call('POST', '/v1/telemetry/priority-events', {
        eventId,
        participationId: member.participationId,
        sourceId: `e2e-${member.userId}`,
        sourceType: 'phone',
        type: 'sos',
        deviceTime: new Date().toISOString(),
      }),
      202,
      'sos',
    );
    await rosterEntry(member, 'the member in distress', (m) => m.inDistress);
    const alert = await waitFor(
      'the alert',
      async () => {
        const alerts = await c2.call('GET', `/v1/incidents/${incidentId}/alerts?state=open`);
        ok(alerts, 200, 'alerts');
        return alerts.data.items.find((a) => a.sourceEventId === eventId);
      },
      15_000,
    );
    ok(
      await c2.call('POST', `/v1/alerts/${alert.alertId}/resolve-sos`, {
        note: 'Exercise over',
        expectedVersion: alert.version,
      }),
      200,
      'resolve',
    );
    await rosterEntry(member, 'the distress cleared', (m) => !m.inDistress);
  });

  it('FR-305 AC 4: the leader lists the Casual requests, approves one into the team, and rejects another', async () => {
    for (const user of [casualA, casualB]) {
      const joined = await join(user);
      assert.deepEqual([joined.state, joined.trustLevel], ['pending-approval', 'casual']);
    }
    const listed = await joinListAs(leader);
    ok(listed, 200, 'join requests');
    assert.deepEqual(
      listed.data.items.map((r) => [r.participationId, r.displayName]),
      [casualA, casualB].map((u) => [u.participationId, u.displayName]),
      'oldest first',
    );
    const [a, b] = listed.data.items;
    const approval = { expectedVersion: a.version };

    for (const [what, response] of [
      ['member lists', await joinListAs(member)],
      ['member lists as leader', await joinListAs(member, leader)],
      ['member approves', await decideAs(member, a, 'approve', approval)],
      ['member approves as leader', await decideAs(member, a, 'approve', approval, leader)],
      ['member rejects', await decideAs(member, a, 'reject', approval)],
    ]) {
      refused(response, 404, 'participation.not-found', what);
    }
    refused(
      await decideAs(leader, a, 'approve', { expectedVersion: a.version + 1 }),
      409,
      'concurrency.version-conflict',
      'wrong version',
    );
    refused(
      await decideAs(leader, { participationId: randomUUID() }, 'approve', approval),
      404,
      'participation.not-found',
      'unknown request',
    );
    assert.equal((await participantOf(casualA)).state, 'pending-approval', 'nothing changed');

    const approved = await decideAs(leader, a, 'approve', approval);
    ok(approved, 200, 'approve');
    assert.deepEqual([approved.data.state, approved.data.teamId], ['joined', alphaId]);
    const approvedView = await viewOf(casualA);
    assert.deepEqual(
      [approvedView.participation.state, approvedView.team.teamId, approvedView.team.isLeader],
      ['joined', alphaId, false],
    );

    const rejected = await decideAs(leader, b, 'reject', {
      reason: 'Exercise: no equipment',
      expectedVersion: b.version,
    });
    ok(rejected, 200, 'reject');
    assert.equal(rejected.data.state, 'rejected');
    assert.equal(rejected.data.teamId, undefined);
    assert.equal((await viewOf(casualB)).participation.state, 'rejected');

    // S11-05 AC 3: a request already decided returns a conflict (stale version) and is not decided again.
    refused(
      await decideAs(other, a, 'approve', approval),
      409,
      'concurrency.version-conflict',
      'decided already, stale version',
    );
    refused(
      await decideAs(other, a, 'approve', { expectedVersion: approved.data.version }),
      422,
      'participation.not-pending',
      'decided already, current version',
    );
    refused(
      await decideAs(leader, b, 'approve', { expectedVersion: rejected.data.version }),
      422,
      'participation.not-pending',
      'approve after reject',
    );
    assert.equal((await participantOf(casualA)).teamId, alphaId);

    assert.deepEqual((await joinListAs(leader)).data.items, []);
    const roster = await rosterAs(leader);
    assert.deepEqual(
      roster.data.items.map((m) => m.participationId).sort(),
      [member.participationId, casualA.participationId].sort(),
    );
    const noPosition = roster.data.items.find((m) => m.participationId === casualA.participationId);
    assert.equal(noPosition.position, undefined, 'no position before a report');
    assert.equal(noPosition.positionTime, undefined);
  });

  it('FR-112 AC 2: once the leader leaves the team, the leader commands are refused', async () => {
    await join(casualC);
    const [request] = (await joinListAs(leader)).data.items;
    assert.equal(request.participationId, casualC.participationId);
    const task = await offerTask('Bravo retry', { kind: 'team', id: bravoId });
    await moveToTeam(other, null);
    refused(
      await answerAs(other, task.assignments[0].assignmentId, {
        accept: true,
        expectedVersion: task.version,
      }),
      403,
      'auth.capability-missing',
      'former leader of Bravo answers',
    );

    await moveToTeam(leader, null);
    refused(await rosterAs(leader), 404, 'participation.not-found', 'roster');
    refused(await joinListAs(leader), 404, 'participation.not-found', 'list');
    refused(
      await decideAs(leader, request, 'approve', { expectedVersion: request.version }),
      404,
      'participation.not-found',
      'approve',
    );
    assert.equal((await participantOf(casualC)).state, 'pending-approval');
  });
});
