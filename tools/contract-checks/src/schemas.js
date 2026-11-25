// Loads every shared JSON Schema into one Ajv instance and validates the ICD examples.

import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = join(here, '..', '..', '..');
export const contractsRoot = join(repoRoot, 'contracts');

export function listFiles(dir, pattern) {
  const abs = join(contractsRoot, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs)
    .filter((name) => pattern.test(name))
    .sort()
    .map((name) => join(abs, name));
}

export function createAjv(schemaFiles = listFiles('schemas', /\.schema\.json$/)) {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  addFormats(ajv);
  ajv.addKeyword({ keyword: 'x-classification', schemaType: 'string' });
  const ids = [];
  for (const file of schemaFiles) {
    const schema = JSON.parse(readFileSync(file, 'utf8'));
    ajv.addSchema(schema);
    ids.push({ file, id: schema.$id, schema });
  }
  return { ajv, ids };
}

/** Compile every schema file; throws on unresolved references or invalid schemas. */
export function compileAll({ ajv, ids }) {
  for (const { id } of ids) ajv.getSchema(id);
}

/**
 * Examples live in contracts/examples and are named `<schemaFile>.<Definition>.<label>.json`,
 * for example `location.LocationBatch.minimal.json` validates against
 * `location.schema.json#/$defs/LocationBatch`. Files named `*.invalid.json` must FAIL validation.
 * @returns {string[]} problems
 */
export function checkExamples({ ajv, ids }, examplesDir = join(contractsRoot, 'examples')) {
  const problems = [];
  if (!existsSync(examplesDir)) return problems;
  for (const name of readdirSync(examplesDir)
    .filter((n) => n.endsWith('.json'))
    .sort()) {
    const [schemaName, def, ...rest] = name.replace(/\.json$/, '').split('.');
    const entry = ids.find((e) => e.file.endsWith(`${schemaName}.schema.json`));
    if (!entry || !def) {
      problems.push(
        `examples/${name}: cannot resolve schema (expected <schema>.<Definition>.<label>.json)`,
      );
      continue;
    }
    const validate = ajv.getSchema(`${entry.id}#/$defs/${def}`);
    if (!validate) {
      problems.push(`examples/${name}: definition ${def} not found in ${schemaName}.schema.json`);
      continue;
    }
    const data = JSON.parse(readFileSync(join(examplesDir, name), 'utf8'));
    const expectInvalid = rest.includes('invalid');
    const valid = validate(data);
    if (valid && expectInvalid)
      problems.push(`examples/${name}: expected to be invalid but validates`);
    if (!valid && !expectInvalid) {
      problems.push(`examples/${name}: ${ajv.errorsText(validate.errors, { dataVar: 'example' })}`);
    }
  }
  return problems;
}
