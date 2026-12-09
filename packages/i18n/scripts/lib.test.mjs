import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkCodes,
  collectContractCodes,
  compareLanguages,
  compareWithSource,
  extractKeys,
  flattenKeys,
  loadLocales,
} from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, '..');
const contracts = join(pkg, '..', '..', 'contracts');

const locales = (en, he) => ({
  en: { meta: { name: 'English', dir: 'ltr' }, namespaces: en },
  he: { meta: { name: 'עברית', dir: 'rtl' }, namespaces: he },
});

test('flattenKeys folds nested objects and plural suffixes', () => {
  assert.deepEqual(
    flattenKeys({ a: { b: 'x', c: { d: 'y' } }, n_one: 'one', n_other: 'many' }).sort(),
    ['a.b', 'a.c.d', 'n'],
  );
});

test('compareLanguages reports a key or namespace missing in one language', () => {
  const problems = compareLanguages(
    locales({ ui: { a: '1', b: '2' }, extra: { x: '1' } }, { ui: { a: '1' } }),
  );
  assert.ok(problems.includes('he: missing key ui:b'));
  assert.ok(problems.includes('he: namespace "extra" is missing'));
  assert.deepEqual(compareLanguages(locales({ ui: { a: '1' } }, { ui: { a: '1' } })), []);
});

test('compareLanguages requires name and direction in meta.json', () => {
  const l = locales({ ui: { a: '1' } }, { ui: { a: '1' } });
  l.he.meta = { name: 'עברית', dir: 'sideways' };
  assert.match(compareLanguages(l)[0], /meta\.json needs/);
});

test('extractKeys finds namespaced literal keys only', () => {
  const source = `t('ui:a.b'); t("ui:c"); i18n.t('ui:d', { n: 1 }); t(dynamic); t('noNamespace'); const t = 1;`;
  assert.deepEqual(extractKeys(source), ['ui:a.b', 'ui:c', 'ui:d']);
});

test('compareWithSource reports undefined and unused keys, and ignores the codes and field-codes namespaces', () => {
  const l = locales(
    { ui: { used: '1', unused: '2' }, codes: { x: { y: '1' } }, 'field-codes': { x: { y: '1' } } },
    {},
  );
  const problems = compareWithSource(l, ['ui:used', 'ui:missing']);
  assert.deepEqual(problems.sort(), [
    'key defined but never used: ui:unused',
    'key used in source but not defined: ui:missing',
  ]);
});

test('collectContractCodes finds catalog values of the contract examples', () => {
  const codes = collectContractCodes(contracts);
  assert.ok(codes.get('commStatus')?.has('no-comms'));
  assert.ok(codes.get('commStatus')?.has('ok'), 'previousCommStatus is folded into commStatus');
  assert.ok(codes.get('reasonCode')?.has('stream.gap-detected'));
  assert.ok(codes.get('type')?.has('sos'), 'const discriminators are included');
  assert.ok(
    !codes.get('type')?.has('participant.positions.v1'),
    'message types are not user-facing',
  );
});

test('checkCodes reports a code without translation in a language', () => {
  const codes = new Map([
    ['commStatus', new Set(['ok', 'no-comms'])],
    ['reasonCode', new Set(['a.b-c'])],
  ]);
  const l = locales(
    {
      codes: {
        commStatus: { ok: 'OK', 'no-comms': 'No comms' },
        reasonCode: { a: { 'b-c': 'x' } },
      },
    },
    { codes: { commStatus: { ok: 'תקין' }, reasonCode: {} } },
  );
  const problems = checkCodes(l, codes);
  assert.deepEqual(problems.sort(), [
    'he: missing translation codes:commStatus.no-comms',
    'he: missing translation codes:reasonCode.a.b-c',
  ]);
});

test('the real locales are complete for every contract code', () => {
  const real = loadLocales(join(pkg, 'locales'));
  assert.deepEqual(compareLanguages(real), []);
  assert.deepEqual(checkCodes(real, collectContractCodes(contracts)), []);
});

test('a new language is added with resource files only (A25)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sar-locales-'));
  try {
    cpSync(join(pkg, 'locales'), dir, { recursive: true });
    cpSync(join(dir, 'en'), join(dir, 'xx'), { recursive: true });
    writeFileSync(join(dir, 'xx', 'meta.json'), JSON.stringify({ name: 'Dummy', dir: 'rtl' }));
    const out = join(dir, 'resources.ts');
    const run = spawnSync(
      process.execPath,
      [join(here, 'generate.mjs'), '--locales', dir, '--out', out],
      {
        encoding: 'utf8',
      },
    );
    assert.equal(run.status, 0, run.stderr);
    const generated = spawnSync(
      process.execPath,
      ['-e', `console.log(require('fs').readFileSync(${JSON.stringify(out)}, 'utf8'))`],
      {
        encoding: 'utf8',
      },
    ).stdout;
    assert.match(generated, /"code": "xx"/);
    assert.match(generated, /"dir": "rtl"/);
    assert.equal(
      spawnSync(process.execPath, [
        join(here, 'generate.mjs'),
        '--check',
        '--locales',
        dir,
        '--out',
        out,
      ]).status,
      0,
    );
    writeFileSync(out, '// stale');
    assert.equal(
      spawnSync(process.execPath, [
        join(here, 'generate.mjs'),
        '--check',
        '--locales',
        dir,
        '--out',
        out,
      ]).status,
      1,
      'a stale generated file fails the check',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
