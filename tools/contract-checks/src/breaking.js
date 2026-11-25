// Breaking-change check against the previous version on main (ADR-0004 rule 3, NFR-1102).
// Within a major version only additive, optional changes are allowed. This is a conservative
// structural comparison of the raw documents ($refs are not resolved):
//   - any removed key, removed array item, removed `enum` value, changed scalar
//   - `required` changed in any direction
//   - a constraint keyword added (minimum, maxLength, pattern, ...) or `additionalProperties: false`
// Documentation keys (description, summary, title, examples, ...) and `info` are ignored.
// It cannot see a new required query parameter inside an added array item; review those by hand.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const IGNORED_KEYS = new Set([
  'description',
  'summary',
  'title',
  'example',
  'examples',
  'externalDocs',
  'tags',
  'termsOfService',
  'contact',
  'license',
]);

const CONSTRAINT_KEYS = new Set([
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'pattern',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
  'const',
  'format',
]);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const lastSegment = (path) => path.slice(path.lastIndexOf('/') + 1);
const parentPath = (path) => path.slice(0, path.lastIndexOf('/'));
// Keys inside these maps are user-chosen names, so documentation keys are real names there.
const isNameMap = (path) => /\/(properties|\$defs|definitions)$/.test(path);

/** @returns {string[]} breaking changes found when going from `oldDoc` to `newDoc` */
export function diffContracts(oldDoc, newDoc) {
  const out = [];
  walk(oldDoc, newDoc, '#', out);
  return out;
}

function walk(o, n, path, out) {
  if (Array.isArray(o)) {
    if (!Array.isArray(n)) {
      out.push(`${path}: array was replaced`);
      return;
    }
    const key = lastSegment(path);
    const inNameMap = isNameMap(parentPath(path));
    if (!inNameMap && key === 'required') {
      for (const x of n.filter((v) => !o.includes(v))) out.push(`${path}: "${x}" became required`);
      for (const x of o.filter((v) => !n.includes(v)))
        out.push(`${path}: "${x}" is no longer required`);
      return;
    }
    if (!inNameMap && (key === 'enum' || key === 'type')) {
      for (const x of o.filter((v) => !n.includes(v))) out.push(`${path}: value "${x}" removed`);
      return;
    }
    if (n.length < o.length) out.push(`${path}: array items removed`);
    o.forEach((v, i) => {
      if (i < n.length) walk(v, n[i], `${path}/${i}`, out);
    });
    return;
  }

  if (isObject(o)) {
    if (!isObject(n)) {
      out.push(`${path}: object was replaced`);
      return;
    }
    if (path === '#/info') return;
    const names = isNameMap(path);
    for (const [k, v] of Object.entries(o)) {
      if (!names && IGNORED_KEYS.has(k)) continue;
      if (!(k in n)) {
        out.push(`${path}/${k}: removed`);
        continue;
      }
      walk(v, n[k], `${path}/${k}`, out);
    }
    if (!names) {
      for (const k of Object.keys(n)) {
        if (!(k in o) && CONSTRAINT_KEYS.has(k)) out.push(`${path}/${k}: constraint added`);
      }
      if (n.additionalProperties === false && o.additionalProperties !== false) {
        out.push(`${path}/additionalProperties: closed to extra properties`);
      }
    }
    return;
  }

  if (o !== n) out.push(`${path}: changed ${JSON.stringify(o)} -> ${JSON.stringify(n)}`);
}

// ---- command line: compare working tree files with a base ref ----------------------------

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');
const contractsRoot = join(repoRoot, 'contracts');
const SPEC_DIRS = ['openapi', 'asyncapi', 'schemas'];

const parseFile = (text, file) => (file.endsWith('.json') ? JSON.parse(text) : parse(text));

function contractFiles() {
  const files = [];
  for (const dir of SPEC_DIRS) {
    const abs = join(contractsRoot, dir);
    if (!existsSync(abs)) continue;
    for (const name of readdirSync(abs)) {
      if (/\.(ya?ml|json)$/.test(name)) files.push(join(abs, name));
    }
  }
  return files;
}

function baseVersion(base, file) {
  const rel = relative(repoRoot, file).split('\\').join('/');
  try {
    return execFileSync('git', ['show', `${base}:${rel}`], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null; // the file does not exist on the base: a new contract is not a breaking change
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = process.argv[2] ?? 'origin/main';
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', base], {
      cwd: repoRoot,
      stdio: 'ignore',
    });
  } catch {
    console.error(`Base ref ${base} not found. Fetch it first (CI uses fetch-depth: 0).`);
    process.exit(2);
  }
  let failed = false;
  for (const file of contractFiles()) {
    const rel = relative(repoRoot, file);
    const previous = baseVersion(base, file);
    if (previous === null) {
      console.log(`NEW      ${rel}`);
      continue;
    }
    const problems = diffContracts(
      parseFile(previous, file),
      parseFile(readFileSync(file, 'utf8'), file),
    );
    if (problems.length === 0) {
      console.log(`OK       ${rel}`);
    } else {
      failed = true;
      console.log(`BREAKING ${rel}`);
      for (const p of problems) console.log(`  - ${p}`);
    }
  }
  if (failed) {
    console.error(
      '\nBreaking changes are not allowed within a version (ADR-0004): add a new major version and an ADR.',
    );
    process.exit(1);
  }
}
