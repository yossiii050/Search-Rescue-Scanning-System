// Helpers of the security end-to-end tests (S4-17): operations of the OpenAPI specs, the state of the service databases, statistics, and the
// scan for credentials and tokens.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compose, sql } from './compose.mjs';

const specDir = fileURLToPath(new URL('../../../contracts/openapi/', import.meta.url));
export const specNames = ['operations', 'telemetry', 'coverage', 'identity', 'subject-vault'];

/** The operations of the OpenAPI specs, read from the files (never listed by hand): `{ spec, method, path }`. */
export function specOperations() {
  const operations = [];
  for (const spec of specNames) {
    let path;
    for (const line of readFileSync(`${specDir}${spec}.v1.yaml`, 'utf8').split('\n')) {
      const p = /^ {2}(\/v1\/\S+):\s*$/.exec(line);
      if (p) path = p[1];
      const m = path && /^ {4}(get|post|put|delete|patch):\s*$/.exec(line);
      if (m) operations.push({ spec, method: m[1].toUpperCase(), path });
    }
  }
  return operations;
}

/** The number of `operationId` entries of the specs: an independent count that the parsed operations must match. */
export function specOperationCount() {
  return specNames.reduce(
    (sum, spec) =>
      sum +
      (readFileSync(`${specDir}${spec}.v1.yaml`, 'utf8').match(/^ {6}operationId:/gm) ?? []).length,
    0,
  );
}

/** A path with the given identifiers for its parameters (by name), a random one for the rest. */
export const instantiate = (path, ids = {}) =>
  path.replace(/\{([^}]+)\}/g, (_, name) => ids[name] ?? crypto.randomUUID());

/**
 * A fingerprint of the content of the tables a request could write, per database: the row count and a hash of every row (so an update is seen, and
 * an insert and a delete cannot cancel each other). Background jobs write only `security_events`, the read models, and the processed-event tables,
 * which are not part of it. A rejected request must not change it.
 */
export async function stateOfDatabases() {
  const tables = {
    identity: ['users', 'audit_entries', 'qualification_tags', 'catalog_state', 'outbox'],
    operations: [
      'incidents',
      'participations',
      'reference_points',
      'subjects',
      'entries',
      'outbox',
    ],
    subject_vault: ['sensitive_data', 'sensitive_access', 'outbox'],
    telemetry: ['batches', 'reports', 'participant_state', 'outbox'],
  };
  const state = {};
  for (const [database, names] of Object.entries(tables))
    for (const table of names) {
      const schemas = await sql(
        database,
        `SELECT table_schema FROM information_schema.tables WHERE table_name = '${table}' AND table_schema NOT IN ('pg_catalog', 'information_schema')`,
      );
      for (const [schema] of schemas) {
        const [[count, hash]] = await sql(
          database,
          `SELECT count(*), coalesce(md5(string_agg(md5(t::text), '' ORDER BY md5(t::text))), '') FROM ${schema}.${table} t`,
        );
        state[`${database}.${schema}.${table}`] = `${count}:${hash}`;
      }
    }
  return state;
}

export function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

export const statistics = (values) => ({
  n: values.length,
  p50: percentile(values, 50),
  p95: percentile(values, 95),
  max: Math.max(...values),
});

/**
 * Credentials and tokens a test knows about, as `{ label, value }`. A token is searched whole and by its payload and signature segments, so a
 * partial copy is found too.
 */
export class SecretSet {
  #secrets = [];

  add(label, value) {
    if (typeof value === 'string' && value.length >= 8) this.#secrets.push({ label, value });
  }

  addToken(label, token) {
    if (typeof token !== 'string') return;
    this.add(label, token);
    const [, payload, signature] = token.split('.');
    if (payload && signature) {
      this.add(`${label} (payload)`, payload.slice(0, 60));
      this.add(`${label} (signature)`, signature);
    }
  }

  /** The labels of the secrets found in `text` (never the secrets themselves). */
  findIn(text) {
    return [...new Set(this.#secrets.filter((s) => text.includes(s.value)).map((s) => s.label))];
  }

  get size() {
    return this.#secrets.length;
  }
}

/** The logs of the services: files named by `E2E_LOG_FILES` (comma separated), else `docker compose logs`. */
export async function serviceLogs() {
  const files = process.env.E2E_LOG_FILES;
  if (files)
    return files
      .split(',')
      .map((file) => ({ source: file.trim(), text: readFileSync(file.trim(), 'utf8') }));
  return [{ source: 'docker compose logs', text: await compose('logs', '--no-color') }];
}

/** A data-only dump of the databases of the services (not of Keycloak, which keeps password hashes by design). */
export async function databaseDumps() {
  const dumps = [];
  for (const database of ['identity', 'operations', 'telemetry', 'coverage'])
    dumps.push({
      source: `database ${database}`,
      text: await compose(
        'exec',
        '-T',
        'postgres',
        'pg_dump',
        '-U',
        process.env.POSTGRES_USER ?? 'sar',
        '-d',
        database,
        '--data-only',
      ),
    });
  return dumps;
}
