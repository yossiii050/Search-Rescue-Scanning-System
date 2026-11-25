import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { formatIssues, validateFixture, type MockFixture } from '@sar/contracts';
import { generateFixture } from '../index.js';

const samplePath = fileURLToPath(
  new URL('../../samples/negev-small.fixture.json', import.meta.url),
);
const validateFixtureCli = fileURLToPath(
  new URL('../../../../packages/contracts/dist/cli.js', import.meta.url),
);

test('committed small sample matches generator output and passes validateFixture and sar-validate-fixture CLI', () => {
  const raw = readFileSync(samplePath, 'utf8');
  const parsed = JSON.parse(raw) as MockFixture;

  const result = validateFixture(parsed);
  assert.ok(result.ok, result.ok ? '' : formatIssues(result.issues));

  const cliResult = spawnSync(process.execPath, [validateFixtureCli, samplePath], {
    encoding: 'utf8',
  });
  assert.equal(cliResult.status, 0, cliResult.stderr);
  assert.match(cliResult.stdout, /OK\s+/);

  const expected = generateFixture(
    {
      count: 4,
      durationMin: 2,
      seed: 'negev-small-sample',
      center: { lat: 31.01, lon: 34.95 },
      radiusM: 500,
      startTime: '2026-11-25T08:00:00.000Z',
    },
    { enforceDemoRange: false },
  );
  assert.deepEqual(parsed, expected, 'committed sample should stay in sync with generator');
});
