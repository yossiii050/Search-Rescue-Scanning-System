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

export function defaultFieldDemoPasswordPath(env = process.env) {
  const root = env.LOCALAPPDATA || path.join(homedir(), '.config');
  return env.SAR_FIELD_DEMO_PASSWORD_FILE || path.join(root, 'SAR', 'field-demo-password.txt');
}

export async function getFieldDemoPassword({
  env = process.env,
  filePath = defaultFieldDemoPasswordPath(env),
  read = readFile,
  write = writeFile,
  makeDirectory = mkdir,
} = {}) {
  if (env.SAR_FIELD_DEMO_PASSWORD) {
    return {
      password: env.SAR_FIELD_DEMO_PASSWORD,
      source: 'SAR_FIELD_DEMO_PASSWORD environment variable',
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
export const FIELD_DEMO_POINT = { lat: 31.7683, lon: 35.2137 };
