import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatIssues, validateFixture, type MockFixture } from '@sar/contracts';

const fixtureGenCli = fileURLToPath(new URL('../cli.js', import.meta.url));
const validateFixtureCli = fileURLToPath(
  new URL('../../../../packages/contracts/dist/cli.js', import.meta.url),
);

function runGen(args: string[]) {
  return spawnSync(process.execPath, [fixtureGenCli, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

function runValidate(files: string[]) {
  return spawnSync(process.execPath, [validateFixtureCli, ...files], {
    encoding: 'utf8',
  });
}

test('CLI prints help and exits 0 on --help', () => {
  const result = runGen(['--help']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Usage: sar-fixture-gen/);
  assert.match(result.stdout, /--count/);
  assert.match(result.stdout, /--duration-min/);
  assert.match(result.stdout, /--seed/);
  assert.match(result.stdout, /--center/);
  assert.match(result.stdout, /--radius-m/);
  assert.match(result.stdout, /--start-time/);
  assert.match(result.stdout, /--out/);
});

test('AC1 & AC2 & AC3: CLI options write byte-identical fixtures that pass sar-validate-fixture CLI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sar-fixture-gen-'));
  try {
    const fileA = join(dir, 'run-a.fixture.json');
    const fileB = join(dir, 'run-b.fixture.json');
    const args = [
      '--count',
      '30',
      '--duration-min',
      '30',
      '--seed',
      'cli-seed-7',
      '--center',
      '31.25,34.80',
      '--radius-m',
      '650',
      '--start-time',
      '2026-11-25T09:00:00.000Z',
    ];

    const resA = runGen([...args, '--out', fileA]);
    assert.equal(resA.status, 0, resA.stderr);
    const resB = runGen([...args, '--out', fileB]);
    assert.equal(resB.status, 0, resB.stderr);

    const bytesA = readFileSync(fileA);
    const bytesB = readFileSync(fileB);
    assert.ok(bytesA.equals(bytesB), 'CLI must produce byte-identical files for the same seed');

    // Also verify stdout matches --out byte-for-byte (using = syntax as well).
    const resStdout = runGen([
      '--count=30',
      '--duration-min=30',
      '--seed=cli-seed-7',
      '--center=31.25,34.80',
      '--radius-m=650',
      '--start-time=2026-11-25T09:00:00.000Z',
    ]);
    assert.equal(resStdout.status, 0, resStdout.stderr);
    assert.equal(resStdout.stdout, bytesA.toString('utf8'));

    // Validate through both @sar/contracts validateFixture and sar-validate-fixture CLI.
    const parsed = JSON.parse(bytesA.toString('utf8')) as MockFixture;
    const check = validateFixture(parsed);
    assert.ok(check.ok, check.ok ? '' : formatIssues(check.issues));
    assert.equal(parsed.snapshots.operations.participants.length, 30);
    assert.deepEqual(parsed.snapshots.operations.incident.primaryReferencePoint, {
      lat: 31.25,
      lon: 34.8,
    });
    assert.deepEqual(parsed.snapshots.operations.incident.searchAreaShape, {
      type: 'circle',
      radiusM: 650,
    });

    const cliVal = runValidate([fileA]);
    assert.equal(cliVal.status, 0, `sar-validate-fixture failed:\n${cliVal.stderr}`);
    assert.match(cliVal.stdout, /OK\s+/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AC2: CLI maximum bounds (50 participants, 60 minutes) passes sar-validate-fixture CLI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sar-fixture-gen-max-'));
  try {
    const outFile = join(dir, 'max.fixture.json');
    const res = runGen([
      '--count',
      '50',
      '--duration-min',
      '60',
      '--seed',
      'max-cli',
      '--out',
      outFile,
    ]);
    assert.equal(res.status, 0, res.stderr);

    const cliVal = runValidate([outFile]);
    assert.equal(cliVal.status, 0, `sar-validate-fixture failed:\n${cliVal.stderr}`);
    assert.match(cliVal.stdout, /OK\s+/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S3-12: CLI --with-coverage and --long-run (120 min) write deterministic fixtures that pass sar-validate-fixture CLI, and omitting --with-coverage is byte-identical', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sar-fixture-gen-cov-'));
  try {
    const withoutCovFile = join(dir, 'without-cov.fixture.json');
    const withCovFileA = join(dir, 'with-cov-a.fixture.json');
    const withCovFileB = join(dir, 'with-cov-b.fixture.json');
    const longRunFile = join(dir, 'long-run.fixture.json');

    const baseArgs = ['--count', '30', '--duration-min', '30', '--seed', 'cli-cov-42'];

    const resWithout = runGen([...baseArgs, '--out', withoutCovFile]);
    assert.equal(resWithout.status, 0, resWithout.stderr);

    const resCovA = runGen([...baseArgs, '--with-coverage', '--out', withCovFileA]);
    assert.equal(resCovA.status, 0, resCovA.stderr);
    const resCovB = runGen([...baseArgs, '--with-coverage', '--out', withCovFileB]);
    assert.equal(resCovB.status, 0, resCovB.stderr);

    const bytesCovA = readFileSync(withCovFileA);
    const bytesCovB = readFileSync(withCovFileB);
    assert.ok(
      bytesCovA.equals(bytesCovB),
      'CLI --with-coverage must be byte-identical for same seed',
    );

    const parsedWithout = JSON.parse(readFileSync(withoutCovFile, 'utf8')) as MockFixture;
    const parsedWith = JSON.parse(bytesCovA.toString('utf8')) as MockFixture;
    assert.equal(parsedWithout.snapshots.coverage, undefined);
    assert.ok(parsedWith.snapshots.coverage !== undefined);

    const resLong = runGen([
      '--count',
      '30',
      '--seed',
      'cli-long-1',
      '--long-run',
      '--out',
      longRunFile,
    ]);
    assert.equal(resLong.status, 0, resLong.stderr);

    const cliVal = runValidate([withoutCovFile, withCovFileA, longRunFile]);
    assert.equal(cliVal.status, 0, `sar-validate-fixture failed:\n${cliVal.stderr}`);
    assert.match(cliVal.stdout, /OK\s+/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI rejects invalid option values with clear error and exit code 2', () => {
  const invalidCases: { label: string; args: string[]; pattern: RegExp }[] = [
    { label: 'count below 30', args: ['--count', '29'], pattern: /Invalid --count/ },
    { label: 'count above 50', args: ['--count', '51'], pattern: /Invalid --count/ },
    { label: 'non-integer count', args: ['--count', '35.5'], pattern: /Invalid --count/ },
    {
      label: 'duration below 30',
      args: ['--duration-min', '29'],
      pattern: /Invalid --duration-min/,
    },
    {
      label: 'duration above 60',
      args: ['--duration-min', '61'],
      pattern: /Invalid --duration-min/,
    },
    {
      label: 'non-integer duration',
      args: ['--duration-min', 'abc'],
      pattern: /Invalid --duration-min/,
    },
    { label: 'empty seed', args: ['--seed', ''], pattern: /Invalid --seed/ },
    { label: 'center missing lon', args: ['--center', '31.01'], pattern: /Invalid --center/ },
    { label: 'center lat out of range', args: ['--center', '91,34.95'], pattern: /latitude/ },
    { label: 'center lon out of range', args: ['--center', '31.01,181'], pattern: /longitude/ },
    { label: 'center non-numeric', args: ['--center', 'north,east'], pattern: /Invalid --center/ },
    { label: 'radius zero', args: ['--radius-m', '0'], pattern: /Invalid --radius-m/ },
    { label: 'radius negative', args: ['--radius-m', '-50'], pattern: /Invalid --radius-m/ },
    { label: 'radius too small', args: ['--radius-m', '5'], pattern: /Invalid --radius-m/ },
    { label: 'radius too large', args: ['--radius-m', '100000'], pattern: /Invalid --radius-m/ },
    {
      label: 'start-time missing milliseconds',
      args: ['--start-time', '2026-11-25T08:00:00Z'],
      pattern: /Invalid --start-time/,
    },
    {
      label: 'start-time non-UTC offset',
      args: ['--start-time', '2026-11-25T08:00:00.000+02:00'],
      pattern: /Invalid --start-time/,
    },
    {
      label: 'start-time invalid calendar date',
      args: ['--start-time', '2026-02-30T08:00:00.000Z'],
      pattern: /Invalid --start-time/,
    },
    { label: 'empty out path', args: ['--out', ''], pattern: /Invalid --out/ },
    { label: 'unknown flag', args: ['--bogus', '1'], pattern: /Unknown option/ },
    { label: 'missing flag value', args: ['--count'], pattern: /Missing value/ },
    { label: 'positional argument', args: ['extra.json'], pattern: /Unexpected positional/ },
  ];

  for (const testCase of invalidCases) {
    const res = runGen(testCase.args);
    assert.equal(res.status, 2, `expected exit 2 for ${testCase.label}, got ${res.status}`);
    assert.match(
      res.stderr,
      testCase.pattern,
      `stderr for ${testCase.label} did not match ${testCase.pattern}: ${res.stderr}`,
    );
  }
});
