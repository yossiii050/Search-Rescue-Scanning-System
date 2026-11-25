import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import { checkClassification } from '../src/classification.js';
import { contractsRoot } from '../src/schemas.js';

const here = dirname(fileURLToPath(import.meta.url));
const realRepo = join(here, '..', '..', '..');

// Remove x-classification from the first property found anywhere in the document.
function stripFirstClassification(node) {
  if (node === null || typeof node !== 'object') return false;
  if (node.properties && typeof node.properties === 'object') {
    for (const schema of Object.values(node.properties)) {
      if (schema && schema['x-classification'] !== undefined) {
        delete schema['x-classification'];
        return true;
      }
    }
  }
  return Object.values(node).some(stripFirstClassification);
}

test('real AsyncAPI and JSON Schema files fails the classification check when one property loses its class', () => {
  const files = [
    ['asyncapi/c2-realtime.v1.yaml', parse],
    ['asyncapi/bus-telemetry.v1.yaml', parse],
    ['schemas/location.schema.json', JSON.parse],
  ];
  for (const [rel, parser] of files) {
    const doc = parser(readFileSync(join(contractsRoot, rel), 'utf8'));
    assert.deepEqual(checkClassification(doc, rel), [], `${rel} starts compliant`);
    assert.ok(stripFirstClassification(doc), `${rel} has a classified property`);
    const problems = checkClassification(doc, rel);
    assert.equal(problems.length, 1, rel);
    assert.match(problems[0], /has no x-classification/);
  }
});

// A throwaway git repository with the checker copied in, so the CLI compares a temp
// base commit with a temp working tree and never touches the real repository.
function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'sar-breaking-'));
  const checks = join(root, 'tools', 'contract-checks');
  mkdirSync(join(checks, 'src'), { recursive: true });
  cpSync(join(here, '..', 'src'), join(checks, 'src'), { recursive: true });
  writeFileSync(join(checks, 'package.json'), JSON.stringify({ type: 'module' }));
  symlinkSync(join(realRepo, 'node_modules'), join(root, 'node_modules'));
  mkdirSync(join(root, 'contracts', 'schemas'), { recursive: true });
  const schema = join(root, 'contracts', 'schemas', 'x.schema.json');
  writeFileSync(
    schema,
    JSON.stringify({
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string' }, note: { type: 'string' } },
    }),
  );
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
      cwd: root,
      stdio: 'ignore',
    });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  const run = (base) =>
    spawnSync(process.execPath, [join(checks, 'src', 'breaking.js'), ...(base ? [base] : [])], {
      cwd: root,
      encoding: 'utf8',
    });
  return { schema, run };
}

test('breaking CLI exits 0 when the working tree is additive', () => {
  const { schema, run } = sandbox();
  const doc = JSON.parse(readFileSync(schema, 'utf8'));
  doc.properties.extra = { type: 'number' };
  writeFileSync(schema, JSON.stringify(doc));
  const result = run('HEAD');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /OK\s+contracts/);
});

test('breaking CLI exits 1 and names the file when a property is removed', () => {
  const { schema, run } = sandbox();
  const doc = JSON.parse(readFileSync(schema, 'utf8'));
  delete doc.properties.note;
  writeFileSync(schema, JSON.stringify(doc));
  const result = run('HEAD');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /BREAKING\s+contracts.*x\.schema\.json/);
  assert.match(result.stdout, /properties\/note: removed/);
});

test('breaking CLI exits 1 on a new required property', () => {
  const { schema, run } = sandbox();
  const doc = JSON.parse(readFileSync(schema, 'utf8'));
  doc.required.push('note');
  writeFileSync(schema, JSON.stringify(doc));
  assert.equal(run('HEAD').status, 1);
});

test('breaking CLI treats a file missing from the base as new, not breaking', () => {
  const { schema, run } = sandbox();
  writeFileSync(join(dirname(schema), 'y.schema.json'), JSON.stringify({ type: 'object' }));
  const result = run('HEAD');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /NEW\s+contracts.*y\.schema\.json/);
});

test('breaking CLI exits 2 when the base ref does not exist', () => {
  const { run } = sandbox();
  const result = run('no-such-ref');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Base ref no-such-ref not found/);
});

test('breaking CLI also compares YAML specs', () => {
  const { run, schema } = sandbox();
  const dir = join(dirname(schema), '..', 'openapi');
  mkdirSync(dir);
  const spec = join(dir, 'a.v1.yaml');
  const doc = { openapi: '3.1.0', paths: { '/v1/a': { get: { responses: { 200: {} } } } } };
  writeFileSync(spec, stringify(doc));
  execFileSync('git', ['add', '-A'], { cwd: join(dir, '..', '..') });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'spec'], {
    cwd: join(dir, '..', '..'),
  });
  delete doc.paths['/v1/a'];
  doc.paths['/v1/b'] = { get: { responses: { 200: {} } } };
  writeFileSync(spec, stringify(doc));
  const result = run('HEAD');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /paths.*a: removed/);
});

test('breaking CLI exits 1 when a contract file is deleted or renamed', () => {
  const { schema, run } = sandbox();
  renameSync(schema, join(dirname(schema), 'renamed.schema.json'));
  const result = run('HEAD');
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /REMOVED\s+contracts\/schemas\/x\.schema\.json/);
});
