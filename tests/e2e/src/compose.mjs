// Control of the Compose environment from the scenarios: restart or stop a service, wait for its health, query a database.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { sleep, waitFor } from '@sar/demo/client';

const run = promisify(execFile);
const composeFile = fileURLToPath(new URL('../../../deploy/compose/compose.yaml', import.meta.url));
const profile = process.env.SAR_COMPOSE_PROFILE ?? 'services';

export async function compose(...args) {
  const { stdout } = await run(
    'docker',
    ['compose', '-f', composeFile, '--profile', profile, ...args],
    // `logs` of the whole stack and `pg_dump` of a service database exceed 10 MB after a long run (e2e-security, S9-01).
    { maxBuffer: 512 * 1024 * 1024 },
  );
  return stdout.trim();
}

/** The Docker health status of a service (`healthy`, `starting`, `unhealthy`, or `none`). */
export async function healthOf(service) {
  const id = await compose('ps', '-q', service);
  if (!id) return 'missing';
  const { stdout } = await run('docker', [
    'inspect',
    '-f',
    '{{if .State.Running}}{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}{{else}}stopped{{end}}',
    id,
  ]);
  return stdout.trim();
}

export async function waitHealthy(service, timeoutMs = 120_000) {
  await waitFor(
    `${service} to be healthy`,
    async () => (await healthOf(service)) === 'healthy',
    timeoutMs,
    1000,
  );
}

/** Restarts the service and returns when it reports healthy again (the time of that moment is the "recovery"). */
export async function restart(service) {
  await compose('restart', service);
  await waitHealthy(service);
  return Date.now();
}

export async function stopService(service) {
  await compose('stop', service);
}

export async function startService(service) {
  await compose('start', service);
  await waitHealthy(service);
  return Date.now();
}

/** Runs SQL against the database of a service and returns the rows as arrays of strings (`psql -tA`, `|` separated). */
export async function sql(database, statement) {
  if (/[;\\]/.test(statement.replace(/;\s*$/, '')))
    throw new Error('sql(): one statement without backslashes');
  const out = await compose(
    'exec',
    '-T',
    'postgres',
    'psql',
    '-U',
    process.env.POSTGRES_USER ?? 'sar',
    '-d',
    database,
    '-tAF',
    '|',
    '-c',
    statement,
  );
  return out === '' ? [] : out.split('\n').map((line) => line.split('|'));
}

export { sleep };
