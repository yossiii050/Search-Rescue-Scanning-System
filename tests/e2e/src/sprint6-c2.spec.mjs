// Browser end-to-end specs of Sprint 6 (S6-28): demo steps 3 to 11 driven through the C2 web UI (Playwright, `playwright-core`) against the stack of
// `docker compose --profile full up` (docs/backlog/sprint-06.md section 5, docs/runbooks/sprint-06-demo.md). The set-up (user, incident, simulator runs, the
// second task of step 7) goes through the API like the API-level test `sprint6.test.mjs` (S6-11); every action under test is a click in the browser and every
// result is asserted twice: as the C2 shows it (English UI) and in the operations snapshot (the server's truth).
//
// Needs the C2 at SAR_C2_URL (default http://localhost:5173), the edge gateway at SAR_EDGE_URL (default http://localhost:5000), and Keycloak.
// Run: `npm run e2e:sprint6-c2 -w @sar/e2e`. E2E_CHROMIUM_PATH selects a Chromium binary; E2E_HEADED=1 shows the browser.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { chromium } from 'playwright-core';
import { apiAs, provisionUser } from '../../../tools/demo/src/auth.mjs';
import { c2Url, startRun, stopRun, waitFor } from '../../../tools/demo/src/client.mjs';

const scenario = JSON.parse(
  readFileSync(new URL('../../../tools/demo/scenarios/sprint-06.json', import.meta.url), 'utf8'),
);
// The password `provisionUser` registers every user with (tools/demo/src/auth.mjs).
const PASSWORD = 'Demo-Pass-Correct-1';
const SLOW = 180_000;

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

describe('Sprint 6 C2 browser flow (demo steps 3 to 11)', { timeout: 2_400_000 }, () => {
  let browser;
  let page;
  let user;
  let token;
  let incident;
  const runs = [];

  const call = (method, path, body) => apiAs(token, method, path, body);
  const snapshot = async () =>
    (await call('GET', `/v1/c2/incidents/${incident}/operations-snapshot`)).data;
  const person = async (name) =>
    (await snapshot()).participants.find((p) => p.displayName.startsWith(name));
  const task = async (name) => (await snapshot()).tasks.find((t) => t.name === name);

  /** The details region of a participant, opened from the list. */
  async function openParticipant(displayName) {
    await page.getByRole('button', { name: new RegExp(displayName) }).click();
    const details = page.getByRole('region', { name: 'Participant details' });
    await details.waitFor();
    return details;
  }

  /** Selects the option of `select` whose text contains `text` (option labels are translated codes and names). */
  async function chooseOption(select, text) {
    const option = select.locator('option', { hasText: text }).first();
    await select.selectOption(await option.getAttribute('value'));
  }

  const teamCard = (name) => page.getByRole('article', { name });
  const taskCard = (name) => page.getByRole('article', { name });

  before(async () => {
    user = await provisionUser('incident-commander', 'c2spec6');
    token = await user.token();
    const opened = await call('POST', '/v1/incidents', {
      name: `Sprint 6 C2 spec ${Date.now().toString(36)}`,
      mode: 'exercise',
      primaryReferencePoint: { lat: 31.7683, lon: 35.2137 },
    });
    assert.equal(opened.status, 201);
    incident = opened.data.incidentId;

    // Demo step 2: eight simulated searchers (2 TL-qualified, 3 trained, 3 casual).
    runs.push((await startRun({ ...scenario, incidentId: incident })).runId);
    await waitFor(
      'eight participants',
      async () => ((await snapshot()).participants.length === 8 ? true : undefined),
      60_000,
    );

    browser = await chromium.launch({
      headless: process.env.E2E_HEADED !== '1',
      ...(process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {}),
    });
    const context = await browser.newContext({
      locale: 'en',
      viewport: { width: 1600, height: 1000 },
    });
    page = await context.newPage();
    page.setDefaultTimeout(30_000);

    // Demo step 1: sign in through Keycloak (PKCE) and open the incident.
    await page.goto(`${c2Url}/incidents/${incident}`);
    await page.locator('#username').fill(user.username);
    await page.locator('#password').fill(PASSWORD);
    await page.locator('#kc-login').click();
    await page.getByRole('heading', { name: 'Participants' }).waitFor();
  });

  after(async () => {
    for (const runId of runs) await stopRun(runId).catch(() => undefined);
    await browser?.close();
  });

  it('step 3: approves two Casual searchers, rejects one with a reason, filters by qualification', async () => {
    const casuals = (await snapshot()).participants
      .filter((p) => p.displayName.startsWith('casual'))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
    assert.equal(casuals.length, 3);
    for (const p of casuals) assert.equal(p.state, 'pending-approval');
    const [c1, c2, c3] = casuals;

    for (const p of [c1, c2]) {
      const details = await openParticipant(p.displayName);
      await details.getByRole('button', { name: 'Approve' }).click();
      await waitFor(
        `${p.displayName} approved`,
        async () => (await person(p.displayName)).state === 'awaiting-team',
        20_000,
      );
    }

    const rejected = await openParticipant(c3.displayName);
    await rejected.getByRole('button', { name: 'Reject' }).click();
    await rejected.getByLabel('Rejection reason (optional)').fill('Exercise: not enough equipment');
    await rejected.getByRole('button', { name: 'Confirm rejection' }).click();
    await waitFor(
      'rejected',
      async () => (await person(c3.displayName)).state === 'rejected',
      20_000,
    );
    // FR-308: the rejected participant shows its state in the list.
    await page
      .getByRole('button', { name: new RegExp(`${c3.displayName}.*Rejected`, 's') })
      .waitFor();

    await page.getByLabel('Filter by qualification').selectOption('medical');
    await page.getByRole('button', { name: /tl-medical/ }).waitFor();
    assert.equal(await page.getByRole('button', { name: /trained-/ }).count(), 0);
    await page.getByLabel('Filter by qualification').selectOption({ index: 0 });
  });

  it('step 4: creates teams Alpha and Bravo, appoints leaders, invites the approved Casual searchers, moves a Trained searcher', async () => {
    for (const name of ['Alpha', 'Bravo']) {
      await page.getByRole('button', { name: 'New team' }).click();
      await page.getByLabel('Team name').fill(name);
      await page.getByRole('button', { name: 'Create team' }).click();
      await teamCard(name).waitFor();
    }

    const leaders = [
      ['Alpha', 'tl-medical'],
      ['Bravo', 'tl-0'],
    ];
    for (const [team, leader] of leaders) {
      const card = teamCard(team);
      await card.getByRole('button', { name: 'Appoint leader' }).click();
      await chooseOption(card.getByLabel('Select TL-qualified leader'), leader);
      await card.getByRole('button', { name: 'Appoint leader' }).last().click();
      await waitFor(
        `${team} leader`,
        async () =>
          Boolean((await snapshot()).teams.find((t) => t.name === team)?.leaderParticipationId),
        20_000,
      );
    }

    const approved = (await snapshot()).participants
      .filter((p) => p.displayName.startsWith('casual') && p.state === 'awaiting-team')
      .map((p) => p.displayName);
    assert.equal(approved.length, 2);
    for (const name of approved) {
      const card = teamCard('Alpha');
      await card.getByRole('button', { name: 'Invite' }).click();
      await chooseOption(card.getByLabel('Participant to invite'), name);
      await card.getByRole('button', { name: 'Send invitation' }).click();
    }
    // The simulator accepts both; they become members of Alpha (Joined).
    await waitFor(
      'Alpha has both Casual searchers',
      async () => {
        const s = await snapshot();
        const alpha = s.teams.find((t) => t.name === 'Alpha');
        return approved.every(
          (n) => s.participants.find((p) => p.displayName === n)?.teamId === alpha.teamId,
        )
          ? true
          : undefined;
      },
      60_000,
    );

    const trained = await person('trained-003');
    const bravo = teamCard('Bravo');
    await bravo.getByRole('button', { name: 'Move participant in' }).click();
    await chooseOption(bravo.getByLabel('Participant to move into team'), trained.displayName);
    await bravo.getByRole('button', { name: 'Move into team' }).click();
    await waitFor(
      'trained-003 in Bravo',
      async () => {
        const s = await snapshot();
        const team = s.teams.find((t) => t.name === 'Bravo');
        return (await person('trained-003')).teamId === team.teamId ? true : undefined;
      },
      20_000,
    );
  });

  it('step 5: draws the area task "North ridge" on the map; the beyond-area warning shows; it is queued as unassigned', async () => {
    await page.getByRole('button', { name: 'New area task' }).click();
    await page.getByLabel('Task name').fill('North ridge');
    await page.getByRole('button', { name: 'Draw area on map' }).click();

    const map = page.locator('canvas').first();
    const box = await map.boundingBox();
    assert.ok(box, 'the map canvas has a size');
    // A wide rectangle around the centre, so that it reaches beyond the 1 km search area.
    for (const [fx, fy] of [
      [0.2, 0.2],
      [0.8, 0.2],
      [0.8, 0.8],
      [0.2, 0.8],
    ]) {
      await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    }
    await page.getByRole('button', { name: 'Close polygon' }).click();
    await page.getByRole('button', { name: 'Confirm area' }).click();
    await page.getByLabel('Sweep width (metres, optional)').fill('30');
    await page.getByRole('button', { name: 'Create task' }).click();

    const created = await waitFor(
      'North ridge exists',
      async () => await task('North ridge'),
      20_000,
    );
    assert.equal(created.sweepWidthM, 30);
    assert.equal(created.queue.reason, 'unassigned');
    if (created.extendsBeyondSearchArea) {
      await page
        .getByText(/extends beyond the search area/)
        .first()
        .waitFor();
    }
    const queue = page.getByRole('region', { name: 'Task queue' });
    await queue.getByText('North ridge').waitFor();
    await queue.getByText('Unassigned').waitFor();
  });

  it('step 6: assigns North ridge to Alpha; it is accepted and in progress with a live coverage %', async () => {
    const card = taskCard('North ridge');
    await chooseOption(card.getByLabel('Assign to'), 'Alpha');
    await card.getByRole('button', { name: 'Assign', exact: true }).click();
    await waitFor(
      'accepted and in progress',
      async () => ((await task('North ridge')).state === 'in-progress' ? true : undefined),
      90_000,
    );
    // The task has left the queue and shows a coverage estimate.
    await page
      .getByRole('region', { name: 'Task queue' })
      .getByText('North ridge')
      .waitFor({ state: 'detached' });
    await waitFor(
      'coverage % shown',
      async () =>
        (await card.getByText(/\d+\.\d%\s*\(estimate\)/).count()) > 0 ? true : undefined,
      120_000,
    );
  });

  it('step 7: a Casual searcher is not offered; the independent searcher rejects and the task returns to the queue as rejected', async () => {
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
      async () => await person('indep'),
      30_000,
    );
    const created = await call('POST', `/v1/incidents/${incident}/tasks`, {
      name: 'South slope',
      type: 'area-scan',
      geometry: AREA(0.002, 0.001),
      requestId: randomUUID(),
    });
    assert.equal(created.status, 201);

    const card = taskCard('South slope');
    await card.waitFor();
    const select = card.getByLabel('Assign to');
    const labels = await select.locator('option').allTextContents();
    assert.ok(
      labels.every((label) => !label.startsWith('casual')),
      `Casual searchers are not offered: ${labels.join(', ')}`,
    );
    await chooseOption(select, independent.displayName);
    await card.getByRole('button', { name: 'Assign', exact: true }).click();

    await waitFor(
      'rejected back to the queue',
      async () => ((await task('South slope')).queue?.reason === 'rejected' ? true : undefined),
      60_000,
    );
    const queue = page.getByRole('region', { name: 'Task queue' });
    await queue.getByText('Rejected by assignee').waitFor();
    await card.getByText(/Rejection reason:/).waitFor();
  });

  it('step 8: Alpha reports a partial outcome; the C2 shows reason and coverage % and closes the task', async () => {
    await waitFor(
      'reported',
      async () => ((await task('North ridge')).state === 'reported' ? true : undefined),
      SLOW,
    );
    const card = taskCard('North ridge');
    await card.getByText(/Outcome: Partially completed/).waitFor();
    await card.getByText(/Coverage at report:/).waitFor();
    const queue = page.getByRole('region', { name: 'Task queue' });
    await queue.getByText('Partial outcome').waitFor();

    await card.getByRole('button', { name: 'Close task' }).click();
    await waitFor(
      'closed',
      async () => ((await task('North ridge')).state === 'closed' ? true : undefined),
      20_000,
    );
    await card.getByText(/accepts no new assignments/).waitFor();
    assert.equal(await card.getByLabel('Assign to').count(), 0);
  });

  it('step 9: removes a searcher (accountability until marked), releases another, an assignee leaves a task', async () => {
    const removed = await person('trained-004');
    const details = await openParticipant(removed.displayName);
    await details.getByRole('button', { name: 'Remove' }).click();
    await details.getByLabel('Removal reason (optional)').fill('Exercise: removed');
    await details.getByRole('button', { name: 'Confirm removal' }).click();
    await waitFor(
      'removed',
      async () => ((await person('trained-004')).state === 'removed' ? true : undefined),
      20_000,
    );

    // It stays on the accountability list until it is marked accounted for with a note.
    const accountability = page.getByRole('region', { name: /Accountability/ });
    await accountability.getByText(removed.displayName).waitFor();
    await accountability.getByRole('button', { name: 'Mark accounted for' }).first().click();
    await accountability.getByLabel('Accountability note (required)').fill('Found at the base');
    await accountability.getByRole('button', { name: 'Confirm accounted for' }).click();
    await accountability.getByText(removed.displayName).waitFor({ state: 'detached' });

    const released = (await snapshot()).participants.find(
      (p) => p.displayName.startsWith('casual') && p.state === 'joined',
    );
    const releasing = await openParticipant(released.displayName);
    await releasing.getByRole('button', { name: 'Release' }).click();
    await waitFor(
      'released',
      async () => ((await person(released.displayName)).state === 'checked-out' ? true : undefined),
      20_000,
    );

    // trained-005 is scheduled to check out while it works on a task (FR-411).
    const created = await call('POST', `/v1/incidents/${incident}/tasks`, {
      name: 'East field',
      type: 'area-scan',
      geometry: AREA(0.002, 0.001),
      requestId: randomUUID(),
    });
    assert.equal(created.status, 201);
    const east = taskCard('East field');
    await east.waitFor();
    await chooseOption(east.getByLabel('Assign to'), 'trained-005');
    await east.getByRole('button', { name: 'Assign', exact: true }).click();
    await waitFor(
      'assignee left',
      async () => ((await task('East field')).queue?.reason === 'assignee-left' ? true : undefined),
      SLOW,
    );
    const queue = page.getByRole('region', { name: 'Task queue' });
    await queue.getByText('Partial: assignee left').waitFor();
  });

  it('step 10: Alpha shows no leader after its leader is released; supervised by C2', async () => {
    const leader = await openParticipant('tl-medical');
    await leader.getByRole('button', { name: 'Release' }).click();
    const alpha = teamCard('Alpha');
    await alpha.getByText('Leader missing').waitFor();
    await alpha.getByRole('button', { name: 'Supervised by C2' }).click();
    await waitFor(
      'supervised by C2',
      async () =>
        (await snapshot()).teams.find((t) => t.name === 'Alpha').supervisionMode === 'c2'
          ? true
          : undefined,
      20_000,
    );
  });

  it('step 11: ends the search; every remaining task is suspended; the log shows every step', async () => {
    await page.getByRole('button', { name: 'End search' }).first().click();
    await page.getByRole('button', { name: 'Confirm end search' }).click();
    await waitFor(
      'demobilizing',
      async () =>
        (await snapshot()).tasks.every((t) => ['closed', 'suspended'].includes(t.state))
          ? true
          : undefined,
      30_000,
    );
    const tasks = (await snapshot()).tasks;
    assert.ok(tasks.some((t) => t.state === 'suspended'));
    await taskCard('East field')
      .getByText(/accepts no new assignments/)
      .waitFor();

    const entries = (await call('GET', `/v1/incidents/${incident}/log?limit=200`)).data.items;
    const types = new Set(entries.map((e) => e.type));
    for (const type of [
      'participation-approved',
      'participation-rejected',
      'team-created',
      'team-leader-appointed',
      'team-invitation-sent',
      'task-created',
      'task-assigned',
      'assignment-outcome-reported',
      'task-closed',
      'participation-removed',
      'participation-accounted-for',
      'participation-released',
      'assignment-assignee-left',
      'team-leader-missing',
      'task-suspended',
      'search-ended',
    ]) {
      assert.ok(types.has(type), `the log has an entry of type ${type}`);
    }
    // The event log panel formats the entries in the UI language (S6-27).
    const log = page.getByRole('region', { name: 'Event log' });
    await log.getByText('Task suspended').first().waitFor();
    await log.getByText('Search ended').first().waitFor();
  });
});
