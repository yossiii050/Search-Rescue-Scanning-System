// Breaking-change check against the previous version on main (ADR-0004 rule 3, NFR-1102).
// Within a major version only additive, optional changes are allowed. This is a conservative
// structural comparison of the raw documents ($refs are not resolved). Breaking:
//   - a removed key, array item, `enum` value or `type`, or a changed scalar
//   - `required` changed in any direction
//   - a keyword ADDED to an existing schema or object (required, enum, allOf, not, pattern,
//     maxLength, unevaluatedProperties, ...), except documentation keys and `x-` extensions
//   - an item appended to `allOf` or `security`, or a required parameter appended to `parameters`
//   - a contract file that exists on the base but is gone (deleted or renamed)
// Allowed: new entries in name maps (properties, $defs, paths, responses, components, channels,
// messages, ...), new `oneOf`/`anyOf` alternatives, documentation changes, and `info` changes.
// Relaxations (removing a constraint or a `required` entry) are flagged too: they are not additive.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

// Documentation and harmless metadata: changes and additions are ignored.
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
  'deprecated',
  'operationId',
  '$comment',
]);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const seg = (k) => String(k).replace(/~/g, '~0').replace(/\//g, '~1');
const lastSegment = (path) => path.slice(path.lastIndexOf('/') + 1);
const parentPath = (path) => path.slice(0, path.lastIndexOf('/'));
// Keys inside these maps are user-chosen names: new entries are additive, and documentation
// keys are real names there.
const NAME_MAPS =
  /\/(properties|\$defs|definitions|paths|responses|content|components|schemas|parameters|securitySchemes|channels|operations|messages|servers)$/;
// A path item is a map of HTTP methods: adding a method to an existing path is additive (S5-02).
const PATH_ITEM = /^#\/paths\/[^/]+$/;
const isNameMap = (path) => NAME_MAPS.test(path) || PATH_ITEM.test(path);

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
    if (!inNameMap) {
      n.slice(o.length).forEach((item, i) => {
        const where = `${path}/${o.length + i}`;
        if (key === 'allOf') out.push(`${where}: constraint appended to allOf`);
        if (key === 'security') out.push(`${where}: security requirement added`);
        if (
          key === 'parameters' &&
          isObject(item) &&
          (item.required === true || item.in === 'path')
        ) {
          out.push(`${where}: new required parameter`);
        }
      });
    }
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
        out.push(`${path}/${seg(k)}: removed`);
        continue;
      }
      walk(v, n[k], `${path}/${seg(k)}`, out);
    }
    if (!names) {
      for (const k of Object.keys(n)) {
        if (k in o || IGNORED_KEYS.has(k) || k.startsWith('x-')) continue;
        // Adding oneOf / anyOf alternatives or other optional structure is allowed only as a new
        // entry in a name map; a new keyword on an existing object tightens or changes it.
        out.push(`${path}/${seg(k)}: keyword added to an existing definition`);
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

// Contract files that exist on the base ref. A deleted or renamed file is a breaking change.
function baseContractFiles(base) {
  const listing = execFileSync('git', ['ls-tree', '-r', '--name-only', base, '--', 'contracts'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  return listing
    .split('\n')
    .filter((f) => /^contracts\/(openapi|asyncapi|schemas)\/[^/]+\.(ya?ml|json)$/.test(f));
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
  for (const rel of baseContractFiles(base)) {
    if (!existsSync(join(repoRoot, rel))) {
      failed = true;
      console.log(`REMOVED  ${rel}`);
    }
  }
  if (failed) {
    console.error(
      '\nBreaking changes are not allowed within a version (ADR-0004): add a new major version and an ADR.',
    );
    process.exit(1);
  }
}
