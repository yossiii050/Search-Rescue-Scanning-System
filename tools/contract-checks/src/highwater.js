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

  const lookup = (ref, fromFile) => {
    const [filePart, pointer = ''] = ref.split('#');
    const file = filePart ? resolve(dirname(fromFile), filePart) : fromFile;
    let node = docs.get(file);
    for (const part of decodePointer(pointer)) {
      if (node === undefined || node === null) break;
      node = node[part];
    }
    return node === undefined ? null : { node, file, key: `${file}#${pointer}` };
  };

  // Highest class found strictly inside `schema` (-1 when it contains no classified property).
  const contained = (schema, file, seen) => {
    if (!isObject(schema)) return -1;
    let max = -1;
    if (typeof schema.$ref === 'string') {
      const target = lookup(schema.$ref, file);
      if (target && !seen.has(target.key)) {
        seen.add(target.key);
        max = Math.max(max, contained(target.node, target.file, seen));
      }
    }
    for (const word of ['allOf', 'oneOf', 'anyOf', 'prefixItems']) {
      for (const sub of Array.isArray(schema[word]) ? schema[word] : []) {
        max = Math.max(max, contained(sub, file, seen));
      }
    }
    for (const word of ['items', 'additionalProperties', 'not', 'if', 'then', 'else']) {
      max = Math.max(max, contained(schema[word], file, seen));
    }
    if (isObject(schema.properties)) {
      for (const sub of Object.values(schema.properties)) {
        max = Math.max(max, rank(sub?.['x-classification']), contained(sub, file, seen));
      }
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
