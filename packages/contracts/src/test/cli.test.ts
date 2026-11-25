import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fixturePath } from './helpers.js';

const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
const run = (...files: string[]) =>
  spawnSync(process.execPath, [cli, ...files], { encoding: 'utf8' });

test('sar-validate-fixture exits 0 for valid fixtures and prints OK', () => {
  const result = run(fixturePath('valid-rich.fixture.json'));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /OK\s+.*valid-rich\.fixture\.json/);
});

test('sar-validate-fixture exits 1 for an invalid message and names the path', () => {
  const result = run(
    fixturePath('valid-rich.fixture.json'),
    fixturePath('invalid-message-type.fixture.json'),
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /INVALID .*invalid-message-type\.fixture\.json/);
  assert.match(result.stderr, /\/messages\/0\/message\/type/);
  assert.match(result.stdout, /OK\s+.*valid-rich/);
});

test('sar-validate-fixture reports unreadable JSON and usage errors', () => {
  assert.equal(run('/nonexistent/fixture.json').status, 1);
  assert.equal(run().status, 2);
});
