import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { convertReport, convertSession } from './convert.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const fixturesDir = path.join(root, 'apps/field-web/fixtures/tracks');
const schema = JSON.parse(await readFile(new URL('./track.schema.json', import.meta.url), 'utf8'));

function schemaErrors(track) {
  const errors = [];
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
