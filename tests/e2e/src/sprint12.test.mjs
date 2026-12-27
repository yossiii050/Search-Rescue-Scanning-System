// End-to-end test of Sprint 12 (S12-07) on the Compose stack, at the API level, with real Keycloak users through the edge gateway:
//  (a) FR-1002, FR-1010 (S12-01): subject data and photos follow the participation; a non-participant, a pending request, and a
//      checked-out participant get none;
//  (b) FR-310 (S12-04): the invited user sees the invitation and answers it; nobody else can;
//  (c) FR-408 (S12-03): the leader reports the team's task, and a member's own task with what the roster carries.
// The `it` blocks build on each other and run in order.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { apiAs, passwordGrant, provisionUser, seededAdmin } from '@sar/demo/auth';
import { edgeUrl, sleep, waitFor } from '@sar/demo/client';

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
    token,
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

/** A small valid PNG; the server decodes it and re-encodes it (ADR-0022 rule 12). */
function png(side) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const framed = Buffer.alloc(body.length + 8);
    framed.writeUInt32BE(data.length, 0);
    body.copy(framed, 4);
    framed.writeUInt32BE(crc32(body), body.length + 4);
    return framed;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits per channel, RGB
  const rows = Buffer.alloc((side * 3 + 1) * side, 0x80);
  for (let row = 0; row < side; row++) rows[row * (side * 3 + 1)] = 0; // no filter
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

let c2; // incident commander
let leader; // tl-qualified, leads Alpha
let member; // trained
let casual; // no qualification
let stranger; // trained, never joins
let incidentId;
let alphaId;
let subjectId;

const snapshot = async () => {
  const result = await c2.call('GET', `/v1/c2/incidents/${incidentId}/operations-snapshot`);
  ok(result, 200, 'operations snapshot');
  return result.data;
};
const participantOf = async (user) =>
  (await snapshot()).participants.find((p) => p.participationId === user.participationId);

const fieldPath = (user) => `/v1/field/participations/${user.participationId}`;
const viewOf = async (user) => {
  const result = await user.call('GET', fieldPath(user));
  ok(result, 200, `field view of ${user.username}`);
  return result.data;
};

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

const subjectsAs = async (user) => {
  const result = await user.call('GET', `/v1/incidents/${incidentId}/subjects`);
  ok(result, 200, `subjects for ${user.username}`);
  return result.data.items;
};
const photoStatusAs = async (user) =>
  (
    await fetch(`${edgeUrl}/v1/subjects/${subjectId}/photo`, {
      headers: { Authorization: `Bearer ${user.token}` },
    })
  ).status;

/** `clothing` is extended tier by default; `age` is basic (FR-1001). */
async function assertSees(user, tier, what) {
  const items = await subjectsAs(user);
  if (tier === null) {
    assert.deepEqual([items.length, await photoStatusAs(user)], [0, 404], what);
    return;
  }
  assert.equal(items.length, 1, what);
  assert.equal('clothing' in items[0], tier === 'extended', `${what}: the ${tier} tier`);
  assert.equal(await photoStatusAs(user), 200, `${what}: photo`);
}

async function taskState(taskId) {
  return (await snapshot()).tasks.find((task) => task.taskId === taskId).state;
}

/** C2 has an alert of this type about this participant or team (ICD-004 section 1.18). Info alerts are stored resolved. */
async function alertRaised(type, about) {
  await waitFor(
    `the ${type} alert`,
    async () => {
      const page = await c2.call('GET', `/v1/incidents/${incidentId}/alerts?state=all&limit=200`);
      ok(page, 200, 'alerts');
      return page.data.items.some(
        (a) => a.type === type && Object.entries(about).every(([key, value]) => a[key] === value),
      );
    },
    30_000,
    500,
  );
}

before(async () => {
  c2 = await createUser('incident-commander', 'e2e12-c2');
  leader = await createUser(null, 'e2e12-leader');
  member = await createUser(null, 'e2e12-member');
  casual = await createUser(null, 'e2e12-casual');
  stranger = await createUser(null, 'e2e12-stranger');

  const grant = await waitingOutSignInLimit(async () => {
    const result = await passwordGrant(seededAdmin.username, seededAdmin.password);
    if (result.status !== 200) throw new Error(`admin login answered ${result.status}`);
    return result;
  });
  const adminToken = grant.body.access_token;
  await setQualifications(adminToken, leader, ['tl-qualified']);
  await setQualifications(adminToken, member, ['trained']);
  await setQualifications(adminToken, stranger, ['trained']);
  // `operations` learns roles and qualifications from identity events, and a join cannot be repeated.
  await sleep(15_000);

  const opened = await c2.call('POST', '/v1/incidents', {
    name: `E2E Sprint 12 ${unique}`,
    mode: 'exercise',
    primaryReferencePoint: { lat: LAT, lon: LON },
  });
  ok(opened, 201, 'open incident');
  incidentId = opened.data.incidentId;
  ok(
    await c2.call('PUT', `/v1/incidents/${incidentId}/search-area`, {
      shape: { type: 'circle', radiusM: 500 },
      expectedVersion: opened.data.version,
    }),
    200,
    'set the search area',
  );

  const subject = await c2.call('POST', `/v1/incidents/${incidentId}/subjects`, {
    requestId: randomUUID(),
    displayLabel: 'Dana',
    age: 7,
    clothing: 'red jacket',
  });
  ok(subject, 201, 'add subject');
  subjectId = subject.data.subjectId;
  const stored = await fetch(`${edgeUrl}/v1/subjects/${subjectId}/photo`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${c2.token}`, 'Content-Type': 'image/png' },
    body: png(64),
  });
  assert.equal(stored.status, 200, `photo upload: ${await stored.text()}`);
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

describe('Sprint 12: the searcher from the field', () => {
  it('FR-1002: subject data follows the participation', async () => {
    await assertSees(stranger, null, 'not a participant');
    for (const user of [leader, member, casual]) await join(user);
    await assertSees(leader, 'extended', 'team-leader qualified, joined');
    await assertSees(member, 'extended', 'trained, joined');
    assert.equal('searchArea' in (await viewOf(member)).incident, true, 'joined: the search area');
    await assertSees(casual, null, 'pending approval');
    assert.equal('searchArea' in (await viewOf(casual)).incident, false, 'pending: no search area');

    const current = await participantOf(casual);
    ok(
      await c2.call('POST', `/v1/participations/${casual.participationId}/approve`, {
        expectedVersion: current.version,
      }),
      200,
      'approve the casual volunteer',
    );
    await assertSees(casual, 'basic', 'awaiting team');
  });

  it('FR-310: only the invited user answers, and accepting joins the team', async () => {
    alphaId = (await createTeam('Alpha')).teamId;
    await moveToTeam(member, alphaId);
    await appointLeader(alphaId, leader);

    const invite = async () => {
      const team = (await snapshot()).teams.find((t) => t.teamId === alphaId);
      ok(
        await c2.call('POST', `/v1/teams/${alphaId}/invitations`, {
          participationId: casual.participationId,
          expectedVersion: team.version,
        }),
        200,
        'invite',
      );
      const [invitation] = (await viewOf(casual)).invitations;
      assert.equal(invitation.teamName, 'Alpha');
      return {
        path: `/v1/team-invitations/${invitation.invitationId}/response`,
        expectedVersion: invitation.teamVersion,
      };
    };

    const first = await invite();
    ok(
      await casual.call('POST', first.path, {
        accept: false,
        expectedVersion: first.expectedVersion,
      }),
      200,
      'decline',
    );
    assert.equal((await viewOf(casual)).invitations, undefined);
    await alertRaised('team-invitation-declined', {
      participationId: casual.participationId,
      teamId: alphaId,
    }); // FR-310 AC 3

    const second = await invite();
    const answer = { accept: true, expectedVersion: second.expectedVersion };
    refused(
      await member.call('POST', second.path, answer),
      403,
      'auth.capability-missing',
      'another user',
    );
    ok(await casual.call('POST', second.path, answer), 200, 'accept');

    const view = await viewOf(casual);
    assert.deepEqual(
      [view.participation.state, view.team.teamId, view.invitations],
      ['joined', alphaId, undefined],
    );
  });

  it('FR-408: the leader reports the team task and a member’s own task', async () => {
    const teamTask = await offerTask('Alpha ridge', { kind: 'team', id: alphaId });
    const offered = (await viewOf(leader)).assignment;
    ok(
      await answerAs(leader, offered.assignmentId, {
        accept: true,
        expectedVersion: teamTask.version,
      }),
      200,
      'the leader accepts',
    );
    const accepted = (await viewOf(leader)).assignment;
    ok(
      await leader.call('POST', `/v1/assignments/${accepted.assignmentId}/outcome`, {
        outcome: 'completed',
        expectedVersion: accepted.taskVersion,
      }),
      200,
      'team task report',
    );
    assert.equal((await viewOf(leader)).assignment, undefined);
    assert.equal(await taskState(teamTask.taskId), 'reported'); // FR-407 AC 2
    await alertRaised('task-outcome-reported', { taskId: teamTask.taskId, teamId: alphaId }); // FR-408 AC 3

    // The team task over, the member gets one of their own.
    const gully = await offerTask('Alpha gully', {
      kind: 'participation',
      id: member.participationId,
    });
    const own = await waitFor(
      'the offer of the member',
      async () => (await viewOf(member)).assignment,
      30_000,
      500,
    );
    ok(
      await answerAs(member, own.assignmentId, { accept: true, expectedVersion: own.taskVersion }),
      200,
      'the member accepts',
    );
    const roster = await leader.call('GET', `${fieldPath(leader)}/roster`);
    ok(roster, 200, 'roster');
    const entry = roster.data.items.find((m) => m.participationId === member.participationId);
    const forMember = `/v1/assignments/${entry.assignment.assignmentId}/outcome`;
    const partial = {
      outcome: 'partially-completed',
      expectedVersion: entry.assignment.taskVersion,
    };
    refused(
      await leader.call('POST', forMember, partial),
      422,
      'assignment.outcome-reason-required',
      'no reason', // FR-408 AC 1
    );
    ok(
      await leader.call('POST', forMember, { ...partial, reason: 'The gully is flooded' }),
      200,
      'report for the member',
    );
    assert.equal(await taskState(gully.taskId), 'reported');

    // An individual assignee reports their own task (FR-408).
    await offerTask('Alpha spur', { kind: 'participation', id: member.participationId });
    const next = await waitFor(
      'the next offer of the member',
      async () => (await viewOf(member)).assignment,
      30_000,
      500,
    );
    ok(
      await answerAs(member, next.assignmentId, {
        accept: true,
        expectedVersion: next.taskVersion,
      }),
      200,
      'the member accepts again',
    );
    const own2 = (await viewOf(member)).assignment;
    ok(
      await member.call('POST', `/v1/assignments/${own2.assignmentId}/outcome`, {
        outcome: 'completed',
        expectedVersion: own2.taskVersion,
      }),
      200,
      'the member reports their own task',
    );
    assert.equal((await viewOf(member)).assignment, undefined);
  });

  it('FR-1010: check-out ends the access to subject data', async () => {
    const { participation } = await viewOf(member);
    ok(
      await member.call('POST', `/v1/participations/${member.participationId}/state`, {
        targetState: 'checked-out',
        expectedVersion: participation.version,
      }),
      200,
      'check out',
    );
    await assertSees(member, null, 'checked out');
    assert.equal('searchArea' in (await viewOf(member)).incident, false);
  });
});
