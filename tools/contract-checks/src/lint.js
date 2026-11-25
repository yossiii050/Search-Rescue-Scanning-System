// `npm run lint --workspace @sar/contract-checks`
// 1. x-classification on every property (all specs and schemas), and the high-water-mark rule
// 2. every JSON Schema compiles; every example validates (or fails, if named *.invalid.json)
// 3. Redocly lint for OpenAPI, AsyncAPI CLI validate for AsyncAPI

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { parse } from 'yaml';
import { checkClassification } from './classification.js';
import { checkHighWater } from './highwater.js';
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

const docs = new Map();
for (const file of [...openapi, ...asyncapi, ...schemas]) {
  const text = readFileSync(file, 'utf8');
  docs.set(file, file.endsWith('.json') ? JSON.parse(text) : parse(text));
}
for (const [file, doc] of docs) {
  problems.push(...checkClassification(doc, relative(repoRoot, file)));
}
problems.push(...checkHighWater(docs, repoRoot));

const registry = createAjv();
try {
  compileAll(registry);
  problems.push(...checkExamples(registry));
} catch (error) {
  problems.push(`schema compilation failed: ${error.message}`);
}

// The AsyncAPI CLI sends usage metrics unless its config file disables them.
const metricsConfig = join(mkdtempSync(join(tmpdir(), 'sar-asyncapi-')), 'analytics.json');
writeFileSync(
  metricsConfig,
  JSON.stringify({ analyticsEnabled: 'false', infoMessageShown: 'true', userID: 'ci' }),
);

const bin = (name) => join(repoRoot, 'node_modules', '.bin', name);
const run = (name, args) => {
  const result = spawnSync(bin(name), args, {
    cwd: repoRoot,
    stdio: 'inherit',
    env: { ...process.env, ASYNCAPI_METRICS_CONFIG_PATH: metricsConfig },
  });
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
