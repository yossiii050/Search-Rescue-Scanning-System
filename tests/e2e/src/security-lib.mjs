// Helpers of the security end-to-end tests (S4-17): operations of the OpenAPI specs, the state of the service databases, statistics, and the
// scan for credentials and tokens.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compose, sql } from './compose.mjs';

const specDir = fileURLToPath(new URL('../../../contracts/openapi/', import.meta.url));
export const specNames = ['operations', 'telemetry', 'coverage', 'identity'];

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

/** A path with a random identifier for every parameter. */
export const instantiate = (path) => path.replace(/\{[^}]+\}/g, () => crypto.randomUUID());

/**
 * The number of rows of the tables that a request could write, across the databases of the services. A rejected request must not change it.
 * (`security_events` and the identity read models are written by background jobs and are not part of it.)
 */
export async function stateOfDatabases() {
  const statement =
    "SELECT coalesce(sum(((xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1])::text::bigint), 0) FROM information_schema.tables WHERE table_type = 'BASE TABLE' AND table_name IN ('audit_entries', 'users', 'qualification_tags', 'incidents', 'participations', 'batches', 'reports')";
  let total = 0;
  for (const database of ['identity', 'operations', 'telemetry'])
    total += Number((await sql(database, statement))[0][0]);
  return total;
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
