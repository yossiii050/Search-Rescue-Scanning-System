import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

export function percentileNearestRank(samples, percentile) {
  if (samples.length === 0) throw new Error('At least one sample is required.');
  if (!(percentile > 0 && percentile <= 1)) throw new Error('Percentile must be in (0, 1].');
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(percentile * sorted.length) - 1];
}

export function summarizeLatencies(samples) {
  if (samples.length === 0) throw new Error('At least one sample is required.');
  return {
    count: samples.length,
    p50Ms: percentileNearestRank(samples, 0.5),
    p95Ms: percentileNearestRank(samples, 0.95),
    maxMs: Math.max(...samples),
  };
}

/** Pages through `GET /v1/incidents?state=open` (newest first) and returns the first incident that matches. */
export async function findOpenIncident(call, predicate) {
  let cursor;
  do {
    const query = '?state=open&limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
    const page = await call('GET', '/v1/incidents' + query);
    if (page.status !== 200)
      throw new Error('Reading open incidents answered ' + page.status + '.');
    const found = page.data.items.map((item) => item.incident).find(predicate);
    if (found) return found;
    cursor = page.data.nextCursor;
  } while (cursor);
  return undefined;
}

export function makeSosEvent({ eventId, participationId, sourceId, deviceTime }) {
  return {
    eventId,
    participationId,
    sourceId,
    sourceType: 'phone',
    deviceTime,
    type: 'sos',
  };
}

export function defaultFieldDemoPasswordPath(env = process.env, account = FIELD_DEMO_ACCOUNT) {
  const root = env.LOCALAPPDATA || path.join(homedir(), '.config');
  return env[account.fileVariable] || path.join(root, 'SAR', account.fileName);
}

/** Where the password of each stored demo account comes from (the field user, and the C2 user of S9-08). */
export const FIELD_DEMO_ACCOUNT = {
  passwordVariable: 'SAR_FIELD_DEMO_PASSWORD',
  fileVariable: 'SAR_FIELD_DEMO_PASSWORD_FILE',
  fileName: 'field-demo-password.txt',
};
export const FIELD_DEMO_C2_ACCOUNT = {
  passwordVariable: 'SAR_FIELD_DEMO_C2_PASSWORD',
  fileVariable: 'SAR_FIELD_DEMO_C2_PASSWORD_FILE',
  fileName: 'field-demo-c2-password.txt',
};

export async function getFieldDemoPassword({
  env = process.env,
  account = FIELD_DEMO_ACCOUNT,
  filePath = defaultFieldDemoPasswordPath(env, account),
  read = readFile,
  write = writeFile,
  makeDirectory = mkdir,
} = {}) {
  if (env[account.passwordVariable]) {
    return {
      password: env[account.passwordVariable],
      source: account.passwordVariable + ' environment variable',
    };
  }

  try {
    const password = (await read(filePath, 'utf8')).trim();
    if (password) return { password, source: `local password file ${filePath}` };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  await makeDirectory(path.dirname(filePath), { recursive: true });
  const password = `Sar-Field-${randomBytes(24).toString('base64url')}!9`;
  try {
    await write(filePath, `${password}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return { password, source: `generated once and saved to ${filePath}` };
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const existing = (await read(filePath, 'utf8')).trim();
    if (!existing) throw new Error(`The local password file at ${filePath} is empty.`);
    return { password: existing, source: `local password file ${filePath}` };
  }
}

export const FIELD_DEMO_INCIDENT_NAME = 'Sprint 8 live field demo';
export const FIELD_DEMO_TASK_NAME = 'Sprint 8 field demo search area';
export const FIELD_DEMO_DISPLAY_NAME = 'Sprint 8 field demo';
export const FIELD_DEMO_USERNAME = 'field-demo';
/** The C2 sign-in for steps 14 to 18 (Incident Commander; S9-08, OQ-172). */
export const FIELD_DEMO_C2_USERNAME = 'field-demo-c2';
export const FIELD_DEMO_C2_DISPLAY_NAME = 'Field demo C2';
export const FIELD_DEMO_POINT = { lat: 31.7683, lon: 35.2137 };

/** Open SOS alerts of an operations snapshot (each must be resolved before a new SOS raises a new takeover). */
export const openSosAlerts = (snapshot) =>
  (snapshot?.alerts ?? []).filter((alert) => alert.type === 'sos' && alert.state !== 'resolved');

/**
 * Ends the search (unless already demobilizing) and closes an Exercise incident; an accountability list that is not
 * empty is overridden with `reason` (FR-213). `call(method, path, body)` returns `{ status, data, reasonCode }`.
 */
export async function closeExerciseIncident(call, incidentId, reason) {
  const current = await call('GET', '/v1/incidents/' + incidentId);
  if (current.status !== 200) {
    throw new Error('Reading incident ' + incidentId + ' answered ' + current.status + '.');
  }
  if (current.data.incident.state === 'closed') return 'already closed';
  let version = current.data.incident.version;
  if (current.data.incident.subStatus !== 'demobilizing') {
    const ended = await call('POST', '/v1/incidents/' + incidentId + '/end-search', {
      expectedVersion: version,
    });
    if (ended.status !== 200) throw new Error('end-search answered ' + ended.status + '.');
    version = ended.data.version;
  }
  let closed = await call('POST', '/v1/incidents/' + incidentId + '/close', {
    outcome: 'exercise',
    expectedVersion: version,
  });
  let how = 'closed';
  if (closed.status === 409 && closed.reasonCode === 'incident.accountability-not-empty') {
    closed = await call('POST', '/v1/incidents/' + incidentId + '/close', {
      outcome: 'exercise',
      override: { reason },
      expectedVersion: version,
    });
    how = 'closed with override (participants still checked in)';
  }
  if (closed.status !== 200) throw new Error('close answered ' + closed.status + '.');
  return how;
}

/**
 * Repeats `attempt()` while it answers `{ status: 429 }`: the edge gateway allows 30 sign-ins per minute, and a setup,
 * a second setup, and a reset in a row come close to it (S9-08). Waits `stepMs` between tries, `maxWaitMs` in all.
 */
export async function retryWhileRateLimited(
  attempt,
  {
    stepMs = 5_000,
    maxWaitMs = 75_000,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log = (line) => console.error(line),
  } = {},
) {
  let waited = 0;
  for (;;) {
    const result = await attempt();
    if (result.status !== 429 || waited >= maxWaitMs) return result;
    if (waited === 0)
      log('The edge sign-in limit (30 per minute) was reached; waiting up to 75 s.');
    await sleep(stepMs);
    waited += stepMs;
  }
}
