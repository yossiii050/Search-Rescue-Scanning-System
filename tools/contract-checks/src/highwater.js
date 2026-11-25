// High-water-mark rule (docs/icd/README.md, "Classification rules"): an object or array property
// is classified at the highest class of any property it contains, recursively. Containment is
// followed through $ref (local and cross-file), allOf / oneOf / anyOf, items and nested properties.

import { dirname, resolve } from 'node:path';
import { CLASSES } from './classification.js';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const rank = (cls) => CLASSES.indexOf(cls);

const decodePointer = (pointer) =>
  pointer
    .split('/')
    .filter((part, i) => !(i === 0 && part === ''))
    .map((part) => decodeURIComponent(part).replace(/~1/g, '/').replace(/~0/g, '~'));

/**
 * @param {Map<string, object>} docs absolute file path -> parsed document
 * @returns {string[]} problems
 */
export function checkHighWater(docs, rootDir = '') {
  const problems = [];
  const show = (file) =>
    rootDir && file.startsWith(rootDir) ? file.slice(rootDir.length + 1) : file;
  const unresolved = new Set();

  // Documents can be referenced by file path (relative $ref) or by their absolute $id URL.
  const byId = new Map();
  for (const [file, doc] of docs) {
    if (isObject(doc) && typeof doc.$id === 'string') byId.set(doc.$id, file);
  }

  const lookup = (ref, fromFile) => {
    const [filePart, pointer = ''] = ref.split('#');
    let file = fromFile;
    if (filePart) file = byId.get(filePart) ?? resolve(dirname(fromFile), filePart);
    let node = docs.get(file);
    for (const part of decodePointer(pointer)) {
      if (node === undefined || node === null) break;
      node = node[part];
    }
    if (node === undefined || node === null) {
      const key = `${file}: ${ref}`;
      if (!unresolved.has(key)) {
        unresolved.add(key);
        problems.push(
          `${show(fromFile)}: unresolved $ref ${ref} (high-water check cannot see its content)`,
        );
      }
      return null;
    }
    return { node, file, key: `${file}#${pointer}` };
  };

  // Subschemas that are part of a schema's instance structure, in every applicator keyword.
  const children = (schema, file) => {
    const out = [];
    if (typeof schema.$ref === 'string') {
      const target = lookup(schema.$ref, file);
      if (target) out.push({ node: target.node, file: target.file, key: target.key });
    }
    const push = (node) => {
      if (isObject(node)) out.push({ node, file });
    };
    for (const word of ['allOf', 'oneOf', 'anyOf', 'prefixItems']) {
      if (Array.isArray(schema[word])) schema[word].forEach(push);
    }
    for (const word of [
      'items',
      'additionalProperties',
      'unevaluatedProperties',
      'unevaluatedItems',
      'contains',
      'propertyNames',
      'not',
      'if',
      'then',
      'else',
    ]) {
      push(schema[word]);
    }
    for (const word of ['properties', 'patternProperties', 'dependentSchemas']) {
      if (isObject(schema[word])) Object.values(schema[word]).forEach(push);
    }
    return out;
  };

  // Highest class found strictly inside `schema`: the declared class of every nested subschema,
  // and whatever those contain (-1 when nothing is classified).
  const contained = (schema, file, seen) => {
    if (!isObject(schema)) return -1;
    let max = -1;
    for (const child of children(schema, file)) {
      if (child.key) {
        if (seen.has(child.key)) continue;
        seen.add(child.key);
      }
      max = Math.max(
        max,
        rank(child.node['x-classification']),
        contained(child.node, child.file, seen),
      );
    }
    return max;
  };

  const visit = (node, file, path) => {
    if (Array.isArray(node)) {
      node.forEach((item, i) => visit(item, file, `${path}/${i}`));
      return;
    }
    if (!isObject(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (['example', 'examples', 'default', 'enum', 'const'].includes(key)) continue;
      if (key === 'properties' && isObject(value)) {
        for (const [name, schema] of Object.entries(value)) {
          const declared = rank(schema?.['x-classification']);
          const inside = contained(schema, file, new Set());
          if (declared >= 0 && inside >= 0 && declared !== inside) {
            problems.push(
              `${show(file)}: ${path}/properties/${name} is ${CLASSES[declared]} but contains ${CLASSES[inside]} (high-water mark)`,
            );
          }
          visit(schema, file, `${path}/properties/${name}`);
        }
      } else {
        visit(value, file, `${path}/${key}`);
      }
    }
  };

  for (const [file, doc] of docs) visit(doc, file, '#');
  return problems;
}
