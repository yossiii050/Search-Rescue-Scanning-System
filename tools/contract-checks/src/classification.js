// Every schema property carries `x-classification` (ADR-0004 rule 4, NFR-701).
// Works on JSON Schema files and on the inline schemas of OpenAPI and AsyncAPI documents.

export const CLASSES = ['Public', 'Internal', 'Personal', 'Sensitive'];

// Keys whose values are data, not schemas: never look for properties inside them.
const DATA_KEYS = new Set(['example', 'examples', 'default', 'enum', 'const']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** @returns {string[]} human-readable problems; empty when the document is compliant */
export function checkClassification(doc, label = 'document') {
  const problems = [];

  const visit = (node, path) => {
    if (Array.isArray(node)) {
      node.forEach((item, i) => visit(item, `${path}/${i}`));
      return;
    }
    if (!isObject(node)) return;

    // Keys of these maps are user-chosen names, so a definition may be called `example` or `enum`.
    const namedEntries = /\/(\$defs|definitions|schemas|messages|responses|parameters)$/.test(path);
    for (const [key, value] of Object.entries(node)) {
      if (!namedEntries && DATA_KEYS.has(key)) continue;
      if (key === 'properties' && isObject(value)) {
        for (const [name, schema] of Object.entries(value)) {
          const where = `${path}/properties/${name}`;
          const cls = isObject(schema) ? schema['x-classification'] : undefined;
          if (cls === undefined) {
            problems.push(`${label}: ${where} has no x-classification`);
          } else if (!CLASSES.includes(cls)) {
            problems.push(
              `${label}: ${where} has invalid x-classification "${cls}" (expected ${CLASSES.join(', ')})`,
            );
          }
          visit(schema, where);
        }
      } else {
        visit(value, `${path}/${key}`);
      }
    }
  };

  visit(doc, '#');
  return problems;
}
