// `npm run lint --workspace @sar/contract-checks`
// 1. x-classification on every property (all specs and schemas)
// 2. every JSON Schema compiles; every example validates (or fails, if named *.invalid.json)
// 3. Redocly lint for OpenAPI, AsyncAPI CLI validate for AsyncAPI

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'yaml';
import { checkClassification } from './classification.js';
import {
  checkExamples,
  compileAll,
  contractsRoot,
  createAjv,
  listFiles,
  repoRoot,
} from './schemas.js';

const openapi = listFiles('openapi', /\.ya?ml$/);
const asyncapi = listFiles('asyncapi', /\.ya?ml$/);
const schemas = listFiles('schemas', /\.json$/);

const problems = [];

for (const file of [...openapi, ...asyncapi]) {
  problems.push(
    ...checkClassification(parse(readFileSync(file, 'utf8')), relative(repoRoot, file)),
  );
}
for (const file of schemas) {
  problems.push(
    ...checkClassification(JSON.parse(readFileSync(file, 'utf8')), relative(repoRoot, file)),
  );
}

const registry = createAjv();
try {
  compileAll(registry);
  problems.push(...checkExamples(registry));
} catch (error) {
  problems.push(`schema compilation failed: ${error.message}`);
}

const bin = (name) => join(repoRoot, 'node_modules', '.bin', name);
const run = (name, args) => {
  const result = spawnSync(bin(name), args, { cwd: repoRoot, stdio: 'inherit' });
  if (result.status !== 0) problems.push(`${name} ${args.join(' ')} failed`);
};

for (const file of openapi)
  run('redocly', ['lint', '--extends', 'minimal', relative(repoRoot, file)]);
for (const file of asyncapi) run('asyncapi', ['validate', relative(repoRoot, file)]);

if (problems.length > 0) {
  console.error(`\nContract checks failed (${relative(repoRoot, contractsRoot)}):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(
  `Contract checks passed: ${openapi.length} OpenAPI, ${asyncapi.length} AsyncAPI, ${schemas.length} JSON Schema files.`,
);
