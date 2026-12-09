// Pure helpers of the i18n checks (ADR-0017, conventions c2-web.md A23 to A25).

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Languages found in a locales directory: `<dir>/<lng>/meta.json` plus one JSON file per namespace. */
export function loadLocales(localesDir) {
  const result = {};
  for (const lng of readdirSync(localesDir, { withFileTypes: true }).filter((d) =>
    d.isDirectory(),
  )) {
    const dir = join(localesDir, lng.name);
    const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
    const namespaces = {};
    for (const file of readdirSync(dir)
      .filter((f) => f.endsWith('.json') && f !== 'meta.json')
      .sort()) {
      namespaces[file.replace(/\.json$/, '')] = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    }
    result[lng.name] = { meta, namespaces };
  }
  return result;
}

/** `{ a: { b: 'x' } }` -> `['a.b']` (plural suffixes `_one`, `_other`, ... are folded to the base key). */
export function flattenKeys(object, prefix = '') {
  const keys = [];
  for (const [key, value] of Object.entries(object)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isObject(value)) keys.push(...flattenKeys(value, path));
    else keys.push(path.replace(/_(zero|one|two|few|many|other)$/, ''));
  }
  return [...new Set(keys)];
}

/** A23 (part 1): every language has exactly the same namespaces and keys. */
export function compareLanguages(locales) {
  const problems = [];
  const languages = Object.keys(locales);
  const reference = languages[0];
  if (!reference) return ['no languages found'];
  const keysOf = (lng, ns) => new Set(flattenKeys(locales[lng].namespaces[ns] ?? {}));
  const namespaces = new Set(languages.flatMap((l) => Object.keys(locales[l].namespaces)));
  for (const ns of namespaces) {
    const all = new Set(languages.flatMap((l) => [...keysOf(l, ns)]));
    for (const lng of languages) {
      if (!(ns in locales[lng].namespaces)) problems.push(`${lng}: namespace "${ns}" is missing`);
      for (const key of all)
        if (!keysOf(lng, ns).has(key)) problems.push(`${lng}: missing key ${ns}:${key}`);
    }
  }
  for (const lng of languages) {
    const { meta } = locales[lng];
    if (typeof meta.name !== 'string' || !['ltr', 'rtl'].includes(meta.dir)) {
      problems.push(`${lng}: meta.json needs "name" and "dir" ("ltr" or "rtl")`);
    }
  }
  return problems;
}

const KEY_CALL = /\bt\(\s*(['"`])([a-z0-9-]+:[^'"`]+)\1/g;

/** Keys referenced in source as `t('namespace:key.path')` (literal keys only). */
export function extractKeys(source) {
  return [...source.matchAll(KEY_CALL)].map((m) => m[2]);
}

/** Turns a template key such as `app-shell:incident.rail.${view}` into a regex; each `${...}` is one segment. */
export function dynamicKeyPattern(key) {
  const parts = key.split(/\$\{[^}]*\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('[^.:]+')}$`);
}

/**
 * A23 (part 2): referenced keys exist; resource keys are referenced (namespaces `codes` and `field-codes` are dynamic).
 * Template keys (`t(\`ns:key.${value}\`)`) are matched against the defined keys instead of being
 * looked up literally: they must match at least one key, and every key they match counts as used.
 */
export function compareWithSource(locales, referenced) {
  const problems = [];
  const reference = Object.keys(locales)[0];
  const defined = new Set();
  for (const [ns, content] of Object.entries(locales[reference].namespaces)) {
    for (const key of flattenKeys(content)) defined.add(`${ns}:${key}`);
  }
  const literal = new Set();
  const dynamic = [];
  for (const key of new Set(referenced)) {
    if (key.includes('${')) dynamic.push({ key, pattern: dynamicKeyPattern(key) });
    else literal.add(key);
  }
  for (const key of literal)
    if (!defined.has(key)) problems.push(`key used in source but not defined: ${key}`);
  for (const { key, pattern } of dynamic)
    if (![...defined].some((d) => pattern.test(d)))
      problems.push(`template key matches no defined key: ${key}`);
  for (const key of defined) {
    if (key.startsWith('codes:') || key.startsWith('field-codes:')) continue;
    if (literal.has(key)) continue;
    if (dynamic.some(({ pattern }) => pattern.test(key))) continue;
    problems.push(`key defined but never used: ${key}`);
  }
  return problems;
}

const CODE_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const REASON_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;

/**
 * Codes that the contracts can put on the wire and the UI must translate. Property names that
 * reference `common.schema.json#/$defs/Code` or `ReasonCode`, plus kebab-case `const` values of
 * discriminators, are looked up as values in the valid contract examples.
 * @returns {Map<string, Set<string>>} property name -> values
 */
export function collectContractCodes(contractsDir) {
  const catalogProps = new Set();
  const constValues = new Map();
  const walkSchema = (node) => {
    if (Array.isArray(node)) return node.forEach(walkSchema);
    if (!isObject(node)) return;
    if (isObject(node.properties)) {
      for (const [name, schema] of Object.entries(node.properties)) {
        const refs = [schema?.$ref, schema?.items?.$ref].filter(Boolean).join(' ');
        if (/\$defs\/(Code|ReasonCode)\b/.test(refs)) catalogProps.add(name);
        if (typeof schema?.const === 'string' && CODE_PATTERN.test(schema.const)) {
          if (!constValues.has(name)) constValues.set(name, new Set());
          constValues.get(name).add(schema.const);
        }
      }
    }
    Object.values(node).forEach(walkSchema);
  };
  const schemasDir = join(contractsDir, 'schemas');
  for (const file of readdirSync(schemasDir).filter((f) => f.endsWith('.schema.json'))) {
    walkSchema(JSON.parse(readFileSync(join(schemasDir, file), 'utf8')));
  }

  const codes = new Map();
  const add = (prop, value) => {
    if (typeof value !== 'string') return;
    const pattern = prop === 'reasonCode' ? REASON_PATTERN : CODE_PATTERN;
    if (!pattern.test(value)) return;
    if (!codes.has(prop)) codes.set(prop, new Set());
    codes.get(prop).add(value);
  };
  for (const [prop, values] of constValues) values.forEach((v) => add(prop, v));
  const aliases = { previousCommStatus: 'commStatus' };
  const walkExample = (node, prop) => {
    if (Array.isArray(node)) return node.forEach((n) => walkExample(n, prop));
    if (isObject(node)) return Object.entries(node).forEach(([k, v]) => walkExample(v, k));
    if (catalogProps.has(prop)) add(aliases[prop] ?? prop, node);
  };
  const examplesDir = join(contractsDir, 'examples');
  if (existsSync(examplesDir)) {
    for (const file of readdirSync(examplesDir).filter(
      (f) => f.endsWith('.json') && !f.endsWith('.invalid.json'),
    )) {
      walkExample(JSON.parse(readFileSync(join(examplesDir, file), 'utf8')), '');
    }
  }
  return codes;
}

/** A24: every collected code has `codes:<property>.<value>` in every language. */
export function checkCodes(locales, codes) {
  const problems = [];
  for (const lng of Object.keys(locales)) {
    const resource = locales[lng].namespaces.codes ?? {};
    for (const [prop, values] of codes) {
      for (const value of values) {
        // Dotted values (reason codes) are nested objects, as i18next resolves them.
        const found = isObject(resource[prop]) && flattenKeys(resource[prop]).includes(value);
        if (!found) problems.push(`${lng}: missing translation codes:${prop}.${value}`);
      }
    }
  }
  return problems;
}
