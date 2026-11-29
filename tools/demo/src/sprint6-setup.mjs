// Prepares a live Sprint 6 environment for a person to try the tasks feature in the C2 (no assertions, nothing is closed afterwards):
// a commander user, an Exercise incident, 8 simulated searchers (docs/backlog/sprint-06.md section 5, step 2), team Alpha with a leader, and one unassigned task.
// Needs the stack of `docker compose --profile full up`. Stop the searchers later with `node tools/demo/src/demo.mjs stop` or by closing the incident.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { apiAs, provisionUser } from './auth.mjs';
import { c2Url, startRun, waitFor } from './client.mjs';

const scenario = JSON.parse(
  readFileSync(new URL('../scenarios/sprint-06.json', import.meta.url), 'utf8'),
);
const PASSWORD = 'Demo-Pass-Correct-1'; // what `provisionUser` registers every user with
const need = (result, status, what) => {
  if (result.status !== status) {
    throw new Error(`${what}: answered ${result.status} ${result.reasonCode ?? ''}`);
  }
  return result.data;
};

const user = await provisionUser('incident-commander', 'tasks-tester');
const token = await user.token();
const call = (method, path, body) => apiAs(token, method, path, body);
const snapshot = async (id) =>
  (await call('GET', `/v1/c2/incidents/${id}/operations-snapshot`)).data;

// The role reaches `operations` through the bus a moment after identity shows it.
const opened = await waitFor(
  'the commander role reaches operations',
  async () => {
    const result = await call('POST', '/v1/incidents', {
      name: `Tasks test ${Date.now().toString(36)}`,
      mode: 'exercise',
      primaryReferencePoint: { lat: 31.7683, lon: 35.2137 },
    });
    return result.status === 403 ? undefined : result;
  },
  20_000,
);
const incident = need(opened, 201, 'open incident').incidentId;

await startRun({ ...scenario, incidentId: incident });
const people = await waitFor(
  'eight simulated searchers',
  async () => {
    const s = await snapshot(incident);
    return s.participants.length === 8 ? s.participants : undefined;
  },
  60_000,
);

let alpha = need(
  await call('POST', `/v1/incidents/${incident}/teams`, { name: 'Alpha', requestId: randomUUID() }),
  201,
  'create team Alpha',
);
const leader = people.find((p) => p.displayName.startsWith('tl-medical'));
alpha = need(
  await call('PUT', `/v1/teams/${alpha.teamId}/leader`, {
    participationId: leader.participationId,
    expectedVersion: alpha.version,
  }),
  200,
  'appoint the Alpha leader',
);

// One task in the queue, ready to be assigned. Roughly 400 m by 300 m, inside the 500 m search area.
const [lon, lat] = [35.2137, 31.7683];
const task = need(
  await call('POST', `/v1/incidents/${incident}/tasks`, {
    name: 'South slope',
    type: 'area-scan',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lon - 0.002, lat - 0.003],
          [lon + 0.002, lat - 0.003],
          [lon + 0.002, lat - 0.001],
          [lon - 0.002, lat - 0.001],
          [lon - 0.002, lat - 0.003],
        ],
      ],
    },
    sweepWidthM: 30,
    instructions: 'Scan the slope in lanes',
    requestId: randomUUID(),
  }),
  201,
  'create the task',
);

console.log(`
Ready.

  Open:      ${c2Url}/incidents/${incident}
  Username:  ${user.username}
  Password:  ${PASSWORD}

  8 simulated searchers are running (3 are Casual and wait for approval), team Alpha has a leader, and the task "${task.name}" is in the queue.
  The simulated searchers accept assignments after about 1 s and report a partial outcome about 40 s after they start working.
`);
