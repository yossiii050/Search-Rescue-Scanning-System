// Demo steps 2 to 11 of Sprint 6 (participation, teams, tasking) at the API level (S6-11; docs/backlog/sprint-06.md section 5), shared by the demo script
// (`sprint6-demo.mjs`) and the end-to-end test (`tests/e2e/src/sprint6.test.mjs`). Needs the stack of `docker compose --profile full up`
// (operations, coverage, telemetry, simulator, edge gateway, Keycloak). Every step asserts what the step is meant to show; the log entries are returned.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { apiAs, provisionUser } from './auth.mjs';
import { coverageSnapshot, startRun, stopRun, waitFor } from './client.mjs';

const scenario = JSON.parse(
  readFileSync(new URL('../scenarios/sprint-06.json', import.meta.url), 'utf8'),
);
const ok = (result, status, what) =>
  assert.equal(result.status, status, `${what}: ${result.status} ${result.reasonCode ?? ''}`);
const AREA = (dLon, dLat) => ({
  type: 'Polygon',
  coordinates: [
    [
      [35.2137 - dLon, 31.7683 - dLat],
      [35.2137 + dLon, 31.7683 - dLat],
      [35.2137 + dLon, 31.7683 + dLat],
      [35.2137 - dLon, 31.7683 + dLat],
      [35.2137 - dLon, 31.7683 - dLat],
    ],
  ],
});

export async function runSprint6(log = () => {}) {
  const user = await provisionUser('incident-commander', 'commander6');
  const token = await user.token();
  const call = (method, path, body) => apiAs(token, method, path, body);
  const snapshot = async (id) =>
    (await call('GET', `/v1/c2/incidents/${id}/operations-snapshot`)).data;
  const task = async (id, taskId) => (await snapshot(id)).tasks.find((t) => t.taskId === taskId);

  // Step 1 (Sprint 5 flow): an Exercise incident.
  // The new role reaches `operations` through the bus a moment after identity shows it on /v1/me, so the first call can still be a 403 (the Sprint 5 script
  // has several seconds of other work in between).
  const opened = await waitFor(
    'the commander role reaches operations',
    async () => {
      const result = await call('POST', '/v1/incidents', {
        name: `Sprint 6 demo ${Date.now().toString(36)}`,
        mode: 'exercise',
        primaryReferencePoint: { lat: 31.7683, lon: 35.2137 },
      });
      return result.status === 403 ? undefined : result;
    },
    20_000,
  );
  ok(opened, 201, 'open incident');
  const incident = opened.data.incidentId;
  const runs = [];
  try {
    // Step 2: eight simulated searchers: 2 TL-qualified (one with medical), 3 trained, 3 casual.
    const run = await startRun({ ...scenario, incidentId: incident });
    runs.push(run.runId);
    const people = await waitFor(
      'eight participants',
      async () => {
        const s = await snapshot(incident);
        return s.participants.length === 8 ? s.participants : undefined;
      },
      60_000,
    );
    const named = (prefix) =>
      people
        .filter((p) => p.displayName.startsWith(prefix))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
    const byIndex = (index) =>
      people.find((p) => p.displayName.endsWith(`-${String(index).padStart(3, '0')}`));
    assert.equal(named('casual').length, 3);
    log(2, `8 simulated searchers: ${people.map((p) => `${p.displayName}:${p.state}`).join(', ')}`);

    // Step 3: three Casual searchers wait; approve two, reject one with a reason; filter by qualification.
    for (const p of named('casual')) assert.equal(p.state, 'pending-approval');
    const [c1, c2, c3] = named('casual');
    for (const p of [c1, c2]) {
      ok(
        await call('POST', `/v1/participations/${p.participationId}/approve`, {
          expectedVersion: p.version,
        }),
        200,
        'approve',
      );
    }
    ok(
      await call('POST', `/v1/participations/${c3.participationId}/reject`, {
        reason: 'Exercise: not enough equipment',
        expectedVersion: c3.version,
      }),
      200,
      'reject',
    );
    const afterApproval = await snapshot(incident);
    assert.equal(
      afterApproval.participants.find((p) => p.participationId === c1.participationId).state,
      'awaiting-team',
    );
    assert.equal(
      afterApproval.participants.find((p) => p.participationId === c3.participationId).state,
      'rejected',
    );
    const medical = afterApproval.participants.filter((p) => p.qualifications?.includes('medical'));
    assert.equal(medical.length, 1);
    log(3, `approved 2, rejected 1; filter medical: ${medical[0].displayName}`);

    // Step 4: teams Alpha and Bravo with TL-qualified leaders; invite the approved Casual searchers to Alpha; move one Trained searcher into Bravo.
    const team = async (name) => {
      const created = await call('POST', `/v1/incidents/${incident}/teams`, {
        name,
        requestId: randomUUID(),
      });
      ok(created, 201, `team ${name}`);
      return created.data;
    };
    let alpha = await team('Alpha');
    let bravo = await team('Bravo');
    const [tlMedical] = named('tl-medical');
    const [tlPlain] = named('tl-0');
    alpha = (
      await call('PUT', `/v1/teams/${alpha.teamId}/leader`, {
        participationId: tlMedical.participationId,
        expectedVersion: alpha.version,
      })
    ).data;
    bravo = (
      await call('PUT', `/v1/teams/${bravo.teamId}/leader`, {
        participationId: tlPlain.participationId,
        expectedVersion: bravo.version,
      })
    ).data;
    for (const p of [c1, c2]) {
      const invited = await call('POST', `/v1/teams/${alpha.teamId}/invitations`, {
        participationId: p.participationId,
        expectedVersion: alpha.version,
      });
      ok(invited, 200, 'invite');
      alpha = invited.data;
    }
    await waitFor(
      'the simulator accepts the invitations',
      async () => {
        const s = await snapshot(incident);
        return [c1, c2].every(
          (p) =>
            s.participants.find((x) => x.participationId === p.participationId)?.teamId ===
            alpha.teamId,
        );
      },
      60_000,
    );
    const trained1 = byIndex(3); // trained-003
    const moving = (await snapshot(incident)).participants.find(
      (p) => p.participationId === trained1.participationId,
    );
    ok(
      await call('PUT', `/v1/participations/${trained1.participationId}/team`, {
        teamId: bravo.teamId,
        expectedVersion: moving.version,
      }),
      200,
      'move',
    );
    log(
      4,
      'Alpha (leader tl-medical) has the two approved Casual searchers; Bravo (leader tl) has a Trained searcher',
    );

    // Step 5: an area task partly outside the search area (warning), in the queue as unassigned. The default search radius is 500 m, so the corners of this area (about 640 m away) are outside it.
    const created = await call('POST', `/v1/incidents/${incident}/tasks`, {
      name: 'North ridge',
      type: 'area-scan',
      geometry: AREA(0.006, 0.003),
      sweepWidthM: 30,
      instructions: 'Scan the ridge line',
      requestId: randomUUID(),
    });
    ok(created, 201, 'create task');
    let north = created.data;
    assert.equal(north.extendsBeyondSearchArea, true);
    assert.equal(north.queue.reason, 'unassigned');
    log(5, 'task "North ridge" created: warning extendsBeyondSearchArea, queue unassigned');

    // Step 6: assign to Alpha; the simulator accepts, members scan inside the task area; Accepted -> In progress; live coverage %.
    north = (
      await call('POST', `/v1/tasks/${north.taskId}/assignments`, {
        assignee: { kind: 'team', id: alpha.teamId },
        expectedVersion: north.version,
      })
    ).data;
    assert.equal(north.state, 'assigned');
    await waitFor(
      'the task is in progress',
      async () => (await task(incident, north.taskId))?.state === 'in-progress',
      90_000,
    );
    const covered = await waitFor(
      'coverage % of the task',
      async () => {
        const stats = (await coverageSnapshot(incident)).stats.tasks.find(
          (t) => t.taskId === north.taskId,
        );
        return stats && stats.coveredPct > 0 ? stats : undefined;
      },
      120_000,
    );
    log(6, `Alpha accepted; task in progress; coverage ${covered.coveredPct.toFixed(1)} %`);

    // Step 7: an independent Trained searcher rejects a task (second run with rejection probability 1); a Casual searcher cannot be assigned.
    const rejecting = await startRun({
      incidentId: incident,
      seed: 7,
      area: scenario.area,
      personas: [{ name: 'indep', trustLevel: 'trained', count: 1 }],
      field: { acceptAssignmentProbability: 0, answerDelaySec: 1 },
    });
    runs.push(rejecting.runId);
    const independent = await waitFor(
      'the independent searcher',
      async () =>
        (await snapshot(incident)).participants.find((p) => p.displayName.startsWith('indep')),
      30_000,
    );
    const created2 = await call('POST', `/v1/incidents/${incident}/tasks`, {
      name: 'South slope',
      type: 'area-scan',
      geometry: AREA(0.002, 0.001),
      requestId: randomUUID(),
    });
    ok(created2, 201, 'create second task');
    let south = created2.data;
    ok(
      await call('POST', `/v1/tasks/${south.taskId}/assignments`, {
        assignee: { kind: 'participation', id: c1.participationId },
        expectedVersion: south.version,
      }),
      422,
      'casual assignee',
    );
    south = (
      await call('POST', `/v1/tasks/${south.taskId}/assignments`, {
        assignee: { kind: 'participation', id: independent.participationId },
        expectedVersion: south.version,
      })
    ).data;
    south = await waitFor(
      'the rejection returns the task to the queue',
      async () => {
        const t = await task(incident, south.taskId);
        return t?.queue?.reason === 'rejected' ? t : undefined;
      },
      60_000,
    );
    log(
      7,
      `the simulator rejected "South slope" (${south.assignments[0].rejectReason}); queue rejected; a Casual assignee is refused`,
    );

    // Step 8: Alpha reports a partial outcome; the task is Reported with the coverage % at report time and in the queue; close it.
    const reported = await waitFor(
      'the partial outcome',
      async () => {
        const t = await task(incident, north.taskId);
        return t?.state === 'reported' ? t : undefined;
      },
      180_000,
    );
    assert.equal(reported.queue.reason, 'partial-outcome');
    assert.equal(
      reported.assignments.find((a) => a.state === 'reported').outcome.code,
      'partially-completed',
    );
    const closed = await call('POST', `/v1/tasks/${reported.taskId}/close`, {
      expectedVersion: reported.version,
    });
    ok(closed, 200, 'close');
    log(
      8,
      `Alpha reported partially-completed (coverage ${reported.assignments.find((a) => a.state === 'reported').outcome.coveredPct ?? 'unknown'} %); task closed`,
    );

    // Step 9: remove a searcher (it stays on the accountability list until accounted for), release another, and the scheduled check-out of the only
    // searcher of an assigned task returns the task to the queue as "assignee left".
    const trained2 = byIndex(4); // trained-004: removed
    const target = byIndex(5); // trained-005: the scenario checks it out while it works on a task (FR-411)
    const current = async (p) =>
      (await snapshot(incident)).participants.find((x) => x.participationId === p.participationId);
    ok(
      await call('POST', `/v1/participations/${trained2.participationId}/remove`, {
        reason: 'Exercise: removed',
        expectedVersion: (await current(trained2)).version,
      }),
      200,
      'remove',
    );
    let accountability = (await call('GET', `/v1/incidents/${incident}/accountability`)).data.items;
    assert.ok(
      accountability.some(
        (i) => i.participationId === trained2.participationId && i.state === 'removed',
      ),
    );
    ok(
      await call('POST', `/v1/participations/${trained2.participationId}/accounted-for`, {
        note: 'Found at the base',
        expectedVersion: (await current(trained2)).version,
      }),
      200,
      'accounted for',
    );
    accountability = (await call('GET', `/v1/incidents/${incident}/accountability`)).data.items;
    assert.ok(!accountability.some((i) => i.participationId === trained2.participationId));
    ok(
      await call('POST', `/v1/participations/${c2.participationId}/release`, {
        expectedVersion: (await current(c2)).version,
      }),
      200,
      'release',
    );
    const east = (
      await call('POST', `/v1/incidents/${incident}/tasks`, {
        name: 'East field',
        type: 'area-scan',
        geometry: AREA(0.002, 0.001),
        requestId: randomUUID(),
      })
    ).data;
    await call('POST', `/v1/tasks/${east.taskId}/assignments`, {
      assignee: { kind: 'participation', id: target.participationId },
      expectedVersion: east.version,
    });
    await waitFor(
      'the check-out during the task',
      async () => (await task(incident, east.taskId))?.queue?.reason === 'assignee-left',
      180_000,
    );
    log(
      9,
      'trained-004 removed and accounted for with a note; casual-007 released; trained-005 left during "East field": queue assignee-left',
    );

    // Step 10: check out Alpha's leader; Alpha shows "no leader"; set it to supervised by C2.
    const leader = await current(tlMedical);
    ok(
      await call('POST', `/v1/participations/${leader.participationId}/release`, {
        expectedVersion: leader.version,
      }),
      200,
      'release leader',
    );
    const leaderless = (await snapshot(incident)).teams.find((t) => t.teamId === alpha.teamId);
    assert.ok(leaderless.leaderMissingSince && !leaderless.leaderParticipationId);
    ok(
      await call('PATCH', `/v1/teams/${alpha.teamId}`, {
        supervisionMode: 'c2',
        expectedVersion: leaderless.version,
      }),
      200,
      'supervised by C2',
    );
    log(10, 'Alpha has no leader and is supervised by C2');

    // Step 11: end the search; every remaining task is suspended; the log shows every step.
    const before = await snapshot(incident);
    const incidentNow = (await call('GET', `/v1/incidents/${incident}`)).data.incident;
    ok(
      await call('POST', `/v1/incidents/${incident}/end-search`, {
        expectedVersion: incidentNow.version,
      }),
      200,
      'end search',
    );
    const after = await snapshot(incident);
    for (const t of after.tasks)
      assert.ok(['closed', 'suspended'].includes(t.state), `${t.name} is ${t.state}`);
    const entries = (await call('GET', `/v1/incidents/${incident}/log?limit=200`)).data.items;
    log(
      11,
      `search ended; ${after.tasks.filter((t) => t.state === 'suspended').length} tasks suspended, ${before.tasks.length} in total; ${entries.length} log entries`,
    );
    return { incident, entries, tasks: after.tasks, teams: after.teams };
  } finally {
    for (const runId of runs) await stopRun(runId).catch(() => undefined);
  }
}
