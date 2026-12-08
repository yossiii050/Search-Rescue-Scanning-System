// Live end-to-end spec of Sprint 8 (S8-13): M2 demo steps 14 to 18 (docs/backlog/sprint-08.md section 5) with two browsers against the
// running Compose stack: the field web app (`VITE_FIELD_GATEWAY=http`, `VITE_FIELD_AUTH=keycloak`) in WebKit with the iPhone profile
// (393x852), and the C2 web in Chromium. Every action under test is a tap or a click; each result is asserted on the other side's
// screen and, where the screen cannot show it (the map is a canvas), through the API the C2 reads.
//
// Isolation: the spec opens its own Exercise incident and uses its own Trained field user and Incident Commander (passwords replaced
// on every run, never stored or printed), so the demo incident "Sprint 8 live field demo" is never touched. The clean-up (resolve
// SOS, check out, end the search, close the incident) runs in `after`, also when a step fails.
//
// The field app runs from this spec on http://127.0.0.1:5174 (an origin of the Keycloak client `field-web`) with
// `field-live.vite.config.mjs`, which proxies `/v1` and `/hubs` to the edge gateway (the edge's CORS allows only the C2 and the
// Tailscale field origin). Port 5174 must be free; the spec stops its server at the end.
//
// Needs the Compose `.env` (SAR_COMPOSE_ENV_FILE) for the edge, C2 and Keycloak admin settings. Run:
//   npm run e2e:sprint8-field -w @sar/e2e
// E2E_CHROMIUM_PATH or E2E_CHROMIUM_CHANNEL (default: the bundled Chromium, else `chrome`) select the C2 browser; E2E_HEADED=1 shows
// both browsers; E2E_SHOTS_DIR saves the last screen of both at the end; E2E_DEBUG=1 logs the requests and hub messages of both pages.
//
// The C2 screen is first given E2E_C2_LIVE_MS (default 10000) to show a result from its live feed, which includes the snapshot it
// reloads itself after a resync (OQ-152). The C2 web drops the live `alert.upserted.v1` and `broadcast.upserted.v1` (OQ-156), so the
// spec then reloads the C2 page (a fresh snapshot) and waits E2E_C2_RELOAD_MS (default 30000); the last test lists what needed the
// reload (a TODO until OQ-156 is fixed). E2E_C2_STRICT_LIVE=1 fails a step instead. Step 15's marker, track and coverage are a fixme
// (OQ-155: the live downlink carries no collection `config`, so the field app records nothing); E2E_RUN_FIXME=1 runs it as a TODO.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from 'playwright-core';
import { apiAs, decode, passwordGrant } from '../../../tools/demo/src/auth.mjs';
import { c2Url, edgeUrl, sleep, waitFor } from '../../../tools/demo/src/client.mjs';
import {
  ensureIncidentCommander,
  ensureTrainedUser,
  getSeededAdminToken,
  throwawayPassword,
} from '../../../tools/demo/src/field-demo-auth.mjs';

const FIELD_PORT = 5174;
const FIELD_URL = `http://127.0.0.1:${FIELD_PORT}`;
const FIELD_USERNAME = process.env.E2E_FIELD_USERNAME ?? 'e2e-s8-field';
const COMMANDER_USERNAME = process.env.E2E_COMMANDER_USERNAME ?? 'e2e-s8-commander';
const C2_LIVE_MS = Number(process.env.E2E_C2_LIVE_MS ?? 10_000);
const C2_RELOAD_MS = Number(process.env.E2E_C2_RELOAD_MS ?? 30_000);
const C2_STRICT_LIVE = process.env.E2E_C2_STRICT_LIVE === '1';
/** The C2 repeats the alarm every 10 s while a Critical alert waits (`ALERT_SOUND_REPEAT_MS`). */
const ALARM_REPEAT_MS = 10_000;
/** node:test has no `fixme`: skipped by default, or run as a TODO (reported, never failing the run) with E2E_RUN_FIXME=1. */
const fixme = (reason) =>
  process.env.E2E_RUN_FIXME === '1' ? { todo: `fixme: ${reason}` } : { skip: `fixme: ${reason}` };
const BROADCAST_TEXT = 'test message';
// The start of the field app's replay track (`lane-sweep`, VITE_FIELD_LOCATION=replay): the incident is opened there, so the
// walk lies in its search area.
const TRACK_START = { lat: 31.782, lon: 34.927 };
const IPHONE = { width: 393, height: 852 };
const headless = process.env.E2E_HEADED !== '1';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const fieldApp = path.join(repo, 'apps', 'field-web');
const locale = (ns) =>
  JSON.parse(
    readFileSync(new URL(`../../../packages/i18n/locales/en/${ns}.json`, import.meta.url), 'utf8'),
  );
const fieldUi = locale('field-ui');
const fieldCodes = locale('field-codes');
const alertsUi = locale('alerts');
const panelsUi = locale('panels');
const shellUi = locale('app-shell');
const codes = locale('codes');
const fill = (text, values) => text.replace(/\{\{(\w+)\}\}/gu, (_, key) => String(values[key]));
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
/** The fixed text before the first placeholder of a translated template ("Delivered {{time}}" -> "Delivered "). */
const lead = (template) => template.split('{{')[0];
const log = (text) => console.log(`[s8-13] ${text}`);

/** An access token of `username` that is renewed (password grant) when it has less than a minute left. */
function tokenOf(username, password, initial) {
  let token = initial;
  return async () => {
    if (!token || decode(token).exp * 1000 - Date.now() < 60_000) {
      const login = await passwordGrant(username, password);
      if (login.status !== 200) throw new Error(`${username} login answered ${login.status}.`);
      token = login.body.access_token;
    }
    return token;
  };
}

function viteBin() {
  const require = createRequire(path.join(fieldApp, 'package.json'));
  const manifest = require.resolve('vite/package.json');
  const { bin } = JSON.parse(readFileSync(manifest, 'utf8'));
  return path.join(path.dirname(manifest), typeof bin === 'string' ? bin : bin.vite);
}

async function portAnswers() {
  try {
    await fetch(FIELD_URL, { signal: AbortSignal.timeout(2_000) });
    return true;
  } catch {
    return false;
  }
}

/** The field app's Vite dev server in live mode (the M2 build switches), with the same-origin proxy to the edge. */
async function startFieldServer() {
  assert.equal(await portAnswers(), false, `port ${FIELD_PORT} must be free for the field app`);
  const child = spawn(
    process.execPath,
    [viteBin(), '--config', fileURLToPath(new URL('field-live.vite.config.mjs', import.meta.url))],
    {
      cwd: fieldApp,
      env: {
        ...process.env,
        VITE_FIELD_GATEWAY: 'http',
        VITE_FIELD_AUTH: 'keycloak',
        VITE_FIELD_LOCATION: 'replay',
        VITE_FIELD_API_BASE_URL: '',
        VITE_FIELD_OIDC_AUTHORITY: `${edgeUrl}/auth/realms/sar`,
        SAR_FIELD_PROXY_TARGET: edgeUrl,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let output = '';
  const keep = (chunk) => {
    output = (output + chunk).slice(-4_000);
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  try {
    await waitFor(
      'the field dev server',
      async () => {
        if (child.exitCode !== null) throw new Error(`the field dev server exited:\n${output}`);
        try {
          return (await fetch(FIELD_URL, { signal: AbortSignal.timeout(2_000) })).ok;
        } catch {
          return false;
        }
      },
      90_000,
      500,
    );
  } catch (error) {
    await stopFieldServer(child);
    throw error;
  }
  return child;
}

async function stopFieldServer(child) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await Promise.race([exited, sleep(10_000)]);
  await waitFor('port 5174 to be free', async () => !(await portAnswers()), 15_000, 500);
}

/**
 * Signs in on the hosted Keycloak page. The values are checked before the submit: WebKit sometimes keeps the focus on the
 * first input while the page settles, and the password would then land in the username field.
 */
async function keycloakLogin(page, username, password) {
  const user = page.locator('#username');
  const secret = page.locator('#password');
  await user.waitFor();
  await page.waitForLoadState('load');
  for (let attempt = 1; ; attempt += 1) {
    await user.fill(username);
    await secret.fill(password);
    if ((await user.inputValue()) === username && (await secret.inputValue()) === password) break;
    assert.ok(attempt < 3, 'the Keycloak login form took the credentials');
  }
  await page.locator('#kc-login').click();
}

/** E2E_DEBUG=1: logs the live messages a page receives on its SignalR hub and the snapshots it loads. */
function traceHub(page, name) {
  const started = performance.now();
  const at = () => `${((performance.now() - started) / 1000).toFixed(1)}s`;
  page.on('websocket', (socket) => {
    log(`${name} ${at()} websocket ${socket.url().split('?')[0]}`);
    socket.on('framereceived', ({ payload }) => {
      for (const part of String(payload).split('\u001e')) {
        if (!part) continue;
        try {
          const frame = JSON.parse(part);
          if (frame.type !== 1) continue;
          const message = frame.arguments?.[0] ?? {};
          const detail = message.data?.stream ? ` (${message.data.stream})` : '';
          log(
            `${name} ${at()} ${frame.target} ${message.type} ${message.stream}#${message.seq ?? ''}` +
              `${message.fromSeq ? ` from ${message.fromSeq}` : ''}${detail}`,
          );
        } catch {
          // not a JSON hub frame
        }
      }
    });
    socket.on('close', () => log(`${name} ${at()} websocket closed`));
  });
  page.on('response', (response) => {
    const url = response.url().split('?')[0];
    if (/\/v1\/|negotiate/u.test(url) && !url.endsWith('/tracks')) {
      log(`${name} ${at()} ${response.request().method()} ${response.status()} ${url}`);
      if (url.endsWith('/downlink') && response.ok()) {
        response.text().then(
          (body) => log(`${name} downlink ${body.slice(0, 600)}`),
          () => undefined,
        );
      }
    }
  });
}

function chromiumOptions() {
  if (process.env.E2E_CHROMIUM_PATH) return { executablePath: process.env.E2E_CHROMIUM_PATH };
  if (process.env.E2E_CHROMIUM_CHANNEL) return { channel: process.env.E2E_CHROMIUM_CHANNEL };
  try {
    if (existsSync(chromium.executablePath())) return {};
  } catch {
    // no bundled Chromium
  }
  return { channel: 'chrome' };
}

describe('Sprint 8 live field + C2 (M2 demo steps 14 to 18)', { timeout: 900_000 }, () => {
  let commander;
  let fieldToken;
  let fieldPassword;
  let displayName;
  let incidentId;
  let incidentName;
  let participationId;
  let fieldServer;
  let webkitBrowser;
  let chromiumBrowser;
  let field;
  let c2;

  const c2Call = async (method, apiPath, body) => apiAs(await commander(), method, apiPath, body);
  const snapshot = async () => {
    const result = await c2Call('GET', `/v1/c2/incidents/${incidentId}/operations-snapshot`);
    assert.equal(result.status, 200, 'operations snapshot');
    return result.data;
  };
  const participant = async () =>
    (await snapshot()).participants.find((item) => item.participationId === participationId);

  /** What the C2 showed from its live feed (true) or only after a page reload (false), for the last test. */
  const livePath = {};

  /**
   * Waits until the C2 shows a result: from its live feed first (`appear(C2_LIVE_MS)`), else, unless E2E_C2_STRICT_LIVE=1,
   * after reloading the page, which loads a fresh snapshot (OQ-156); `reopen` brings back the view the result is in.
   */
  async function c2Shows(what, appear, reopen) {
    try {
      await appear(C2_LIVE_MS);
      livePath[what] = true;
      return;
    } catch (error) {
      if (C2_STRICT_LIVE) throw error;
    }
    livePath[what] = false;
    log(
      `C2: ${what} not shown from the live feed in ${C2_LIVE_MS} ms; reloading the page (OQ-156)`,
    );
    await c2.reload();
    await reopen?.();
    await appear(C2_RELOAD_MS);
  }

  /** Opens a view of the C2 rail; the rail toggles, so an open view is left as it is. */
  async function showView(name) {
    const button = c2
      .getByRole('toolbar', { name: shellUi.incident.rail.label })
      .getByRole('button', { name, exact: true });
    if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
  }
  const participantRow = () =>
    c2.getByRole('button', { name: new RegExp(escape(displayName), 'u') }).first();

  before(async () => {
    const adminToken = await getSeededAdminToken();
    const commanderPassword = throwawayPassword();
    const commanderToken = await ensureIncidentCommander(adminToken, {
      username: COMMANDER_USERNAME,
      displayName: 'S8-13 E2E incident commander',
      password: commanderPassword,
    });
    commander = tokenOf(COMMANDER_USERNAME, commanderPassword, commanderToken);

    fieldPassword = throwawayPassword();
    const fieldUser = await ensureTrainedUser({
      adminToken,
      username: FIELD_USERNAME,
      displayName: 'S8-13 E2E field searcher',
      password: fieldPassword,
    });
    fieldToken = tokenOf(FIELD_USERNAME, fieldPassword, fieldUser.accessToken);
    const me = await apiAs(await fieldToken(), 'GET', '/v1/me');
    assert.equal(me.status, 200);
    displayName = me.data.user.displayName;

    incidentName = `S8-13 live E2E ${new Date().toISOString().slice(0, 19)}Z`;
    const opened = await c2Call('POST', '/v1/incidents', {
      name: incidentName,
      mode: 'exercise',
      primaryReferencePoint: TRACK_START,
    });
    assert.equal(opened.status, 201, `opening the incident: ${opened.reasonCode ?? ''}`);
    incidentId = opened.data.incidentId;
    log(`incident ${incidentId} (${incidentName})`);
    const current = await c2Call('GET', `/v1/incidents/${incidentId}`);
    const area = await c2Call('PUT', `/v1/incidents/${incidentId}/search-area`, {
      shape: { type: 'circle', radiusM: 300 },
      expectedVersion: current.data.incident.version,
    });
    assert.equal(area.status, 200, `setting the search area: ${area.reasonCode ?? ''}`);

    fieldServer = await startFieldServer();

    webkitBrowser = await webkit.launch({ headless });
    const { defaultBrowserType: _webkit, ...iphone } = devices['iPhone 14 Pro'];
    const fieldContext = await webkitBrowser.newContext({
      ...iphone,
      viewport: IPHONE,
      locale: 'en-US',
    });
    await fieldContext.addInitScript(() => {
      globalThis.localStorage.setItem('sar.field.language', 'en');
    });
    field = await fieldContext.newPage();
    field.setDefaultTimeout(30_000);
    if (process.env.E2E_DEBUG === '1') traceHub(field, 'field');

    chromiumBrowser = await chromium.launch({
      headless,
      args: ['--autoplay-policy=no-user-gesture-required'],
      ...chromiumOptions(),
    });
    const c2Context = await chromiumBrowser.newContext({
      locale: 'en-US',
      viewport: { width: 1600, height: 1000 },
    });
    // Counts the tones of the C2's Web Audio alarm (`playTwoToneAlarm` starts one oscillator per tone).
    await c2Context.addInitScript(() => {
      globalThis.localStorage.setItem('sar.language', 'en');
      globalThis.__sarTones = 0;
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function countedStart(...args) {
        globalThis.__sarTones += 1;
        return start.apply(this, args);
      };
    });
    c2 = await c2Context.newPage();
    c2.setDefaultTimeout(30_000);
    if (process.env.E2E_DEBUG === '1') traceHub(c2, 'c2');

    // The commander signs in to the C2 (Keycloak, PKCE) and opens the incident.
    await c2.goto(`${c2Url}/incidents/${incidentId}`);
    await keycloakLogin(c2, COMMANDER_USERNAME, commanderPassword);
    await c2.getByRole('toolbar', { name: shellUi.incident.rail.label }).waitFor();
  });

  after(async () => {
    const step = async (what, action) => {
      try {
        await action();
      } catch (error) {
        log(`clean-up: ${what} failed: ${error.message}`);
      }
    };
    if (process.env.E2E_SHOTS_DIR) {
      await step('saving the screenshots', async () => {
        mkdirSync(process.env.E2E_SHOTS_DIR, { recursive: true });
        await field?.screenshot({ path: path.join(process.env.E2E_SHOTS_DIR, 'field.png') });
        await c2?.screenshot({ path: path.join(process.env.E2E_SHOTS_DIR, 'c2.png') });
      });
    }
    await step('closing the browsers', async () => {
      await webkitBrowser?.close();
      await chromiumBrowser?.close();
    });
    await step('stopping the field dev server', async () => stopFieldServer(fieldServer));
    if (!incidentId) return;

    await step('resolving open SOS alerts', async () => {
      for (const alert of (await snapshot()).alerts ?? []) {
        if (alert.type === 'sos' && alert.state !== 'resolved') {
          await c2Call('POST', `/v1/alerts/${alert.alertId}/resolve-sos`, {
            note: 'S8-13 live E2E clean-up',
            expectedVersion: alert.version,
          });
        }
      }
    });
    await step('checking the field user out', async () => {
      if (!participationId || (await participant())?.state === 'checked-out') return;
      const checkOut = await apiAs(await fieldToken(), 'POST', '/v1/telemetry/priority-events', {
        eventId: randomUUID(),
        participationId,
        sourceId: `s8-13-e2e-cleanup-${participationId}`,
        sourceType: 'phone',
        deviceTime: new Date().toISOString(),
        type: 'check-out',
        payload: {},
      });
      assert.equal(checkOut.status, 202, 'check-out');
      await waitFor(
        'the field user to be checked out',
        async () => (await participant())?.state === 'checked-out',
        15_000,
      );
    });
    await step('closing the incident', async () => {
      const current = await c2Call('GET', `/v1/incidents/${incidentId}`);
      let version = current.data.incident.version;
      if (current.data.incident.state === 'closed') return;
      if (current.data.incident.subStatus !== 'demobilizing') {
        const ended = await c2Call('POST', `/v1/incidents/${incidentId}/end-search`, {
          expectedVersion: version,
        });
        assert.equal(ended.status, 200, `end-search: ${ended.reasonCode ?? ''}`);
        version = ended.data.version;
      }
      let closed = await c2Call('POST', `/v1/incidents/${incidentId}/close`, {
        outcome: 'exercise',
        expectedVersion: version,
      });
      if (closed.status === 409 && closed.reasonCode === 'incident.accountability-not-empty') {
        closed = await c2Call('POST', `/v1/incidents/${incidentId}/close`, {
          outcome: 'exercise',
          override: { reason: 'S8-13 live E2E finished' },
          expectedVersion: version,
        });
      }
      assert.equal(closed.status, 200, `close: ${closed.reasonCode ?? ''}`);
    });
    await step('checking the clean-up', async () => {
      const incident = (await c2Call('GET', `/v1/incidents/${incidentId}`)).data.incident;
      const alerts = (await snapshot()).alerts ?? [];
      const openSos = alerts.filter((alert) => alert.type === 'sos' && alert.state !== 'resolved');
      log(
        `clean-up: incident ${incidentId} state ${incident.state}, open SOS ${openSos.length}, ` +
          `field participant ${(await participant())?.state ?? 'none'}`,
      );
    });
  });

  it('step 14: a Trained user signs in on the iPhone, joins from the backend list, and appears in the C2 (not simulated)', async () => {
    await field.goto(FIELD_URL);
    await field.getByRole('button', { name: fieldUi.signIn.action, exact: true }).click();
    await keycloakLogin(field, FIELD_USERNAME, fieldPassword);

    // The incident list comes from the backend: the incident this run opened is in it.
    await field.getByRole('button', { name: new RegExp(escape(incidentName), 'u') }).click();
    await field.getByRole('checkbox', { name: fieldUi.join.noticeAccept }).check();
    await field.getByRole('button', { name: fieldUi.join.request }).click();
    // Readiness: "Enable location" starts the app's location source (the replay track, VITE_FIELD_LOCATION=replay); the
    // test tone may not play in a headless browser, and sound is not a required item.
    await field.getByRole('button', { name: fieldUi.readiness.location.enable }).click();
    await field.getByRole('button', { name: fieldUi.readiness.sound.enable }).click();
    await field.getByRole('button', { name: fieldUi.readiness.keepOpen.ack }).click();
    await field.getByRole('button', { name: fieldUi.readiness.continueJoin }).click();
    await field.getByRole('button', { name: fieldUi.field.start, exact: true }).waitFor();

    const joined = await waitFor(
      'the participation in the operations snapshot',
      async () => (await snapshot()).participants.find((item) => item.displayName === displayName),
      30_000,
      500,
    );
    participationId = joined.participationId;
    assert.notEqual(joined.isSimulated, true, 'a real participation');
    log(`participation ${participationId} state ${joined.state}`);

    await showView(shellUi.incident.rail.searchers);
    const row = participantRow();
    await row.waitFor();
    assert.doesNotMatch(await row.innerText(), new RegExp(escape(panelsUi.participants.simulated)));
    await row.click();
    const details = c2.getByRole('region', { name: 'Participant details' });
    await details.waitFor();
    assert.equal(await details.getByText(panelsUi.details.simulated).count(), 0);
  });

  it('step 15: Start scan; the C2 lists the participant scanning', async () => {
    await field.getByRole('button', { name: fieldUi.field.start, exact: true }).click();
    await field.getByRole('button', { name: fieldUi.readiness.continueScan, exact: true }).click();
    await field.getByRole('button', { name: fieldUi.field.pause }).waitFor();

    await c2Shows(
      'participant scanning',
      (timeout) => participantRow().filter({ hasText: codes.state.scanning }).waitFor({ timeout }),
      () => showView(shellUi.incident.rail.searchers),
    );
  });

  it(
    'step 15: walking; the C2 shows the marker position, the track, and coverage',
    fixme(
      'OQ-155: the live downlink carries no collection config, so the field app never records or uploads a position',
    ),
    async () => {
      // The marker: the participant has a position (the list and details read the same state as the map layer).
      await showView(shellUi.incident.rail.searchers);
      const row = participantRow();
      await row
        .filter({ hasNotText: panelsUi.participants.noPosition })
        .waitFor({ timeout: 60_000 });
      await row.click();
      const details = c2.getByRole('region', { name: 'Participant details' });
      await details.getByText(panelsUi.details.position, { exact: true }).waitFor();

      // The track: the raw-track points the C2's "Raw tracks" layer loads.
      const points = await waitFor(
        'raw-track points of the walk',
        async () => {
          const tracks = await c2Call(
            'GET',
            `/v1/c2/incidents/${incidentId}/tracks?participationId=${participationId}`,
          );
          assert.equal(tracks.status, 200, 'tracks');
          const found = tracks.data.tracks.find((item) => item.participationId === participationId);
          return (found?.points.length ?? 0) >= 3 ? found.points : undefined;
        },
        60_000,
        1_000,
      );
      log(`track points ${points.length}`);

      // Coverage: the Overview's coverage summary shows an estimate instead of "No coverage recorded yet".
      await showView(shellUi.incident.rail.overview);
      const coverage = c2.getByRole('region', { name: panelsUi.coverage.title });
      const estimate = coverage.getByText(
        new RegExp(`${escape(fill(panelsUi.coverage.estimateValue, { value: '' }))}$`, 'u'),
      );
      await estimate.first().waitFor({ timeout: 180_000 });
      log(`coverage ${(await estimate.first().innerText()).trim()}`);
    },
  );

  it('step 16: SOS held on the phone raises the C2 takeover with sound; acknowledged and resolved in the C2, the phone strip clears', async () => {
    await c2.getByRole('toolbar', { name: shellUi.incident.rail.label }).click(); // a gesture: the C2 unlocks its audio
    const tonesBefore = await c2.evaluate(() => globalThis.__sarTones);

    await field.getByRole('button', { name: fieldUi.critical.open }).click();
    const panel = field.getByRole('dialog', { name: fieldUi.critical.panelTitle });
    const hold = panel.getByRole('button', { name: /^SOS/u });
    await hold.dispatchEvent('pointerdown', { pointerId: 1 });
    await field.waitForTimeout(1_700);
    await hold.dispatchEvent('pointerup', { pointerId: 1 });
    const releasedAt = performance.now();

    const takeover = c2.getByRole('alertdialog', { name: codes.type.sos });
    const liveTakeover = takeover.waitFor({ timeout: C2_LIVE_MS }).then(
      () => performance.now(),
      () => undefined,
    );
    // The phone: delivered, then the panel is closed and the strip stays.
    await panel.getByText(new RegExp(escape(lead(fieldUi.critical.delivered)), 'u')).waitFor();
    await panel.getByRole('button', { name: fieldUi.critical.close, exact: true }).click();
    const strip = field.getByText(new RegExp(escape(lead(fieldUi.critical.strip.delivered)), 'u'));
    await strip.waitFor();

    const sos = await waitFor(
      'the SOS alert in the operations snapshot',
      async () =>
        (await snapshot()).alerts.find(
          (alert) => alert.type === 'sos' && alert.participationId === participationId,
        ),
      30_000,
      500,
    );
    const shownAt = await liveTakeover;
    livePath['SOS takeover'] = shownAt !== undefined;
    if (shownAt === undefined) {
      await c2Shows('SOS takeover', (timeout) => takeover.waitFor({ timeout }));
      log(
        `SOS release to C2 takeover: ${Math.round(performance.now() - releasedAt)} ms after a page reload`,
      );
    } else {
      log(`SOS release to C2 takeover: ${Math.round(shownAt - releasedAt)} ms (goal 5000 ms)`);
    }
    await takeover.getByText(displayName).waitFor();
    if (shownAt === undefined) await takeover.getByRole('heading').first().click(); // the reloaded page needs a gesture for audio
    await waitFor(
      'the C2 alarm tone',
      async () => (await c2.evaluate(() => globalThis.__sarTones)) > (shownAt ? tonesBefore : 0),
      shownAt ? 5_000 : ALARM_REPEAT_MS + 5_000,
    );

    await takeover
      .getByRole('button', { name: alertsUi.takeover.acknowledge, exact: true })
      .click();
    await waitFor(
      'the SOS alert to be acknowledged',
      async () =>
        (await snapshot()).alerts.find((alert) => alert.alertId === sos.alertId)?.acknowledgement,
      30_000,
      500,
    );
    await c2Shows('SOS acknowledgement', (timeout) =>
      takeover.waitFor({ state: 'detached', timeout }),
    );

    await showView(shellUi.incident.rail.alerts);
    await c2.getByRole('button', { name: alertsUi.resolution.resolveSos, exact: true }).click();
    await c2.getByLabel(alertsUi.resolution.resolveSosNoteLabel).fill('S8-13 live E2E: handled');
    await c2.getByRole('button', { name: alertsUi.resolution.confirmResolveSos }).click();
    await waitFor(
      'the SOS alert to be resolved',
      async () =>
        (await snapshot()).alerts.find((alert) => alert.alertId === sos.alertId)?.state ===
        'resolved',
      30_000,
      500,
    );
    await strip.waitFor({ state: 'detached', timeout: 30_000 });
  });

  it('step 17: a critical broadcast "test message" from the C2 takes over the phone; after Acknowledge the C2 lists it acknowledged', async () => {
    await showView(shellUi.incident.rail.alerts);
    const composer = c2.getByRole('region', { name: alertsUi.broadcast.heading });
    assert.equal(await composer.getByLabel(alertsUi.broadcast.scopeLabel).inputValue(), 'all');
    await composer.getByLabel(alertsUi.broadcast.textLabel, { exact: true }).fill(BROADCAST_TEXT);
    await composer.getByRole('button', { name: alertsUi.broadcast.review }).click();
    await composer.getByText(alertsUi.broadcast.confirmTitle).waitFor();
    await composer.getByRole('button', { name: alertsUi.broadcast.confirmSend }).click();

    const message = field.getByRole('alertdialog', {
      name: fieldCodes.downlinkType['critical-broadcast'],
    });
    await message.waitFor();
    await message.getByText(BROADCAST_TEXT).waitFor();
    const box = await message.boundingBox();
    assert.ok(
      box && box.width >= IPHONE.width - 1 && box.height >= IPHONE.height - 1,
      `full screen: ${JSON.stringify(box)}`,
    );
    await message.getByRole('button', { name: fieldUi.messages.ack }).click();
    await message.waitFor({ state: 'detached' });

    await c2Shows(
      'broadcast acknowledgement',
      (timeout) =>
        composer
          .getByText(fill(alertsUi.broadcast.recipientsSummary, { acked: 1, total: 1 }))
          .waitFor({ timeout }),
      () => showView(shellUi.incident.rail.alerts),
    );
    await composer
      .getByRole('listitem')
      .filter({
        hasText: new RegExp(
          `^${escape(displayName)}\\s*${escape(codes.status.acknowledged)}$`,
          'u',
        ),
      })
      .waitFor();
  });

  it('step 18: check-out on the phone is confirmed; the C2 shows the participant checked out', async () => {
    // Check-out is in the bottom sheet: expand it first (a collapsed sheet covers the button).
    const sheet = field.getByRole('button', { name: fieldUi.field.sheetToggle });
    if ((await sheet.getAttribute('aria-expanded')) !== 'true') await sheet.click();
    await field.getByRole('button', { name: fieldUi.field.checkOut, exact: true }).click();
    await field.getByRole('button', { name: fieldUi.field.checkOutConfirm }).click();

    await field.getByRole('heading', { name: fieldUi.checkedOut.title }).waitFor();
    await field.getByText(fieldUi.checkedOut.allDataSent).waitFor();
    await field.getByText(new RegExp(escape(lead(fieldUi.checkedOut.confirmedAt)), 'u')).waitFor();

    assert.equal((await participant()).state, 'checked-out');
    await showView(shellUi.incident.rail.searchers);
    await c2Shows(
      'participant checked out',
      (timeout) =>
        participantRow().filter({ hasText: codes.state['checked-out'] }).waitFor({ timeout }),
      () => showView(shellUi.incident.rail.searchers),
    );
  });

  it(
    'the C2 showed every result from its live feed, without a page reload',
    { todo: 'OQ-156: the C2 web drops the live alert.upserted.v1 and broadcast.upserted.v1' },
    () => {
      log(`C2 live feed: ${JSON.stringify(livePath)}`);
      const reloaded = Object.keys(livePath).filter((what) => !livePath[what]);
      assert.deepEqual(reloaded, [], `shown only after a reload: ${reloaded.join(', ')}`);
    },
  );
});
