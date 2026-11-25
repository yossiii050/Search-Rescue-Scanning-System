import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

// The committed launcher is what npm links as the bin (it exists before the first build).
const launcher = fileURLToPath(new URL('../../scripts/sar-validate-fixture.mjs', import.meta.url));

test('the launcher behaves like the CLI once the package is built', () => {
  const ok = spawnSync(process.execPath, [launcher, fixturePath('valid-rich.fixture.json')], {
    encoding: 'utf8',
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /OK\s+.*valid-rich\.fixture\.json/);
  const bad = spawnSync(
    process.execPath,
    [launcher, fixturePath('invalid-message-type.fixture.json')],
    {
      encoding: 'utf8',
    },
  );
  assert.equal(bad.status, 1);
  assert.equal(spawnSync(process.execPath, [launcher], { encoding: 'utf8' }).status, 2);
});

test('the launcher says how to build when dist is missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sar-launcher-'));
  try {
    mkdirSync(join(dir, 'scripts'));
    copyFileSync(launcher, join(dir, 'scripts', 'sar-validate-fixture.mjs'));
    const result = spawnSync(
      process.execPath,
      [join(dir, 'scripts', 'sar-validate-fixture.mjs'), 'x.json'],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /not built yet.*npm run build -w @sar\/contracts/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
