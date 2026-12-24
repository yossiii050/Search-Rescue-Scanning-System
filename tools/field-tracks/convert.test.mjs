import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { convertReport, convertSession } from './convert.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const fixturesDir = path.join(root, 'apps/field-web/fixtures/tracks');
const schema = JSON.parse(await readFile(new URL('./track.schema.json', import.meta.url), 'utf8'));

function schemaErrors(track) {
  const errors = [];
  for (const key of Object.keys(track)) {
    if (!(key in schema.properties)) errors.push(key);
  }
  if (track.formatVersion !== schema.properties.formatVersion.const) errors.push('formatVersion');
  for (const key of schema.required) {
    if (!(key in track)) errors.push(key);
  }
  if (typeof track.name !== 'string' || track.name.length === 0) errors.push('name');
  if (typeof track.source !== 'string' || track.source.length === 0) errors.push('source');
  if (!Array.isArray(track.fixes) || track.fixes.length === 0) errors.push('fixes');
  for (const [index, fix] of (track.fixes ?? []).entries()) {
    const spec = schema.properties.fixes.items;
    for (const key of spec.required) {
      if (!(key in fix)) errors.push(`fixes[${index}].${key}`);
    }
    for (const [key, value] of Object.entries(fix)) {
      const property = spec.properties[key];
      if (!property) errors.push(`fixes[${index}].${key}`);
      else if (typeof value !== 'number' || !Number.isFinite(value))
        errors.push(`fixes[${index}].${key}`);
      else if (property.minimum !== undefined && value < property.minimum)
        errors.push(`fixes[${index}].${key}`);
      else if (property.maximum !== undefined && value > property.maximum)
        errors.push(`fixes[${index}].${key}`);
      else if (property.exclusiveMaximum !== undefined && value >= property.exclusiveMaximum) {
        errors.push(`fixes[${index}].${key}`);
      }
    }
  }
  if (track.fixes?.some((fix, index) => index > 0 && fix.t < track.fixes[index - 1].t)) {
    errors.push('fixes.t order');
  }
  return errors;
}

test('converts the spike copy-report coverageLab session table', () => {
  const report = {
    coverageLab: {
      walking: {
        rawFixesSampled: {
          columns: ['tMs', 'lat', 'lon', 'accM', 'speedMps', 'heading', 'altM', 'visible'],
          rows: [
            [20_000, 31.2, 34.8, 8, 1.1, 90, 100, 1],
            [0, 31.1, 34.7, 10, null, null, null, 1],
          ],
        },
      },
    },
  };
  const [converted] = convertReport(report, 'phone-gps');
  assert.equal(converted.fileName, 'walking.json');
  assert.equal(converted.track.source, 'phone-gps');
  assert.deepEqual(
    converted.track.fixes.map(({ t }) => t),
    [0, 20_000],
  );
  assert.deepEqual(schemaErrors(converted.track), []);
});

test('keeps the fix with the best accuracy when timestamps match', () => {
  const track = convertSession(
    'same-time',
    {
      rawFixesSampled: {
        columns: ['tMs', 'lat', 'lon', 'accM', 'speedMps', 'heading', 'altM'],
        rows: [
          [1_000, 31.1, 34.7, 12, null, null, null],
          [1_000, 31.2, 34.8, 4, 1.2, 180, 50],
          [1_000, 31.3, 34.9, 7, null, null, null],
        ],
      },
    },
    'phone-gps',
  );
  assert.equal(track.fixes.length, 1);
  assert.equal(track.fixes[0].accuracyM, 4);
  assert.equal(track.fixes[0].lat, 31.2);
  assert.deepEqual(schemaErrors(track), []);
});

test('rejects reports without coverageLab fixes and invalid coordinates', () => {
  assert.throws(() => convertReport({}, 'phone-gps'), /coverageLab/);
  assert.throws(
    () =>
      convertSession(
        'invalid',
        { rawFixesSampled: { columns: ['tMs', 'lat', 'lon', 'accM'], rows: [[0, 91, 34, 5]] } },
        'phone-gps',
      ),
    /latitude/,
  );
});

test('all three example tracks follow the replay schema and demonstrate their named patterns', async () => {
  const files = (await readdir(fixturesDir)).filter((file) => file.endsWith('.json')).sort();
  assert.deepEqual(files, ['lane-sweep.json', 'signal-loss-60s.json', 'straight-walk.json']);
  const tracks = await Promise.all(
    files.map(async (file) => JSON.parse(await readFile(path.join(fixturesDir, file), 'utf8'))),
  );
  for (const track of tracks) assert.deepEqual(schemaErrors(track), [], track.name);
  assert.ok(tracks.every((track) => track.fixes[0].t === 0));
  const [laneSweep, signalLoss, straightWalk] = tracks;
  assert.ok(
    signalLoss.fixes.some(
      (fix, index) => index > 0 && fix.t - signalLoss.fixes[index - 1].t === 60_000,
    ),
  );
  const sweepDirections = laneSweep.fixes
    .slice(1)
    .map((fix, index) => Math.sign(fix.lon - laneSweep.fixes[index].lon));
  assert.ok(sweepDirections.includes(1) && sweepDirections.includes(-1));
  assert.ok(
    straightWalk.fixes.every(
      (fix, index) => index === 0 || fix.lon > straightWalk.fixes[index - 1].lon,
    ),
  );
});

test('the schema check used by these tests rejects malformed tracks', () => {
  const fix = { t: 0, lat: 31.1, lon: 34.7, accuracyM: 5 };
  const valid = { formatVersion: 1, name: 'n', source: 's', fixes: [fix] };
  assert.deepEqual(schemaErrors(valid), []);
  assert.notDeepEqual(schemaErrors({ ...valid, formatVersion: 2 }), []);
  assert.notDeepEqual(schemaErrors({ ...valid, extra: true }), []);
  assert.notDeepEqual(schemaErrors({ ...valid, fixes: [] }), []);
  assert.notDeepEqual(schemaErrors({ ...valid, fixes: [{ ...fix, accuracyM: undefined }] }), []);
  assert.notDeepEqual(schemaErrors({ ...valid, fixes: [{ ...fix, headingDeg: 360 }] }), []);
  assert.notDeepEqual(schemaErrors({ ...valid, fixes: [fix, { ...fix, t: -1 }] }), []);
});

test('omits null optional columns and rebases time to the first fix', () => {
  const track = convertSession(
    'optional',
    {
      rawFixesSampled: {
        columns: ['tMs', 'lat', 'lon', 'accM', 'speedMps', 'heading', 'altM'],
        rows: [
          [5_000, 31.1, 34.7, 10, null, null, null],
          [8_000, 31.2, 34.8, 8, 1.1, 90, 100],
        ],
      },
    },
    'phone-gps',
  );
  assert.deepEqual(track.fixes[0], { t: 0, lat: 31.1, lon: 34.7, accuracyM: 10 });
  assert.deepEqual(track.fixes[1], {
    t: 3_000,
    lat: 31.2,
    lon: 34.8,
    accuracyM: 8,
    speedMps: 1.1,
    headingDeg: 90,
    altitudeM: 100,
  });
});

test('command line writes one schema-valid file per session and fails on bad input', async () => {
  const run = promisify(execFile);
  const script = path.join(import.meta.dirname, 'convert.mjs');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'field-tracks-'));
  try {
    const columns = ['tMs', 'lat', 'lon', 'accM', 'speedMps', 'heading', 'altM', 'visible'];
    const report = {
      coverageLab: {
        'Walk A': { rawFixesSampled: { columns, rows: [[0, 31.1, 34.7, 9, null, null, null, 1]] } },
        'Walk B': { rawFixesSampled: { columns, rows: [[0, 31.2, 34.8, 7, 1, 45, 10, 1]] } },
        empty: { analysis: {} },
      },
    };
    const input = path.join(dir, 'report.json');
    await writeFile(input, JSON.stringify(report), 'utf8');
    const outDir = path.join(dir, 'out');
    await run(process.execPath, [script, input, '--out-dir', outDir, '--source', 'test-run']);
    const files = (await readdir(outDir)).sort();
    assert.deepEqual(files, ['walk-a.json', 'walk-b.json']);
    for (const file of files) {
      const track = JSON.parse(await readFile(path.join(outDir, file), 'utf8'));
      assert.equal(track.source, 'test-run');
      assert.deepEqual(schemaErrors(track), [], file);
    }

    const bad = path.join(dir, 'bad.json');
    await writeFile(bad, JSON.stringify({ coverageLab: {} }), 'utf8');
    await assert.rejects(run(process.execPath, [script, bad, '--out-dir', outDir]), (error) => {
      assert.notEqual(error.code, 0);
      assert.match(error.stderr, /coverageLab/);
      return true;
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('S10-05 deliberate break (throwaway)', () => assert.fail('deliberate break'));
