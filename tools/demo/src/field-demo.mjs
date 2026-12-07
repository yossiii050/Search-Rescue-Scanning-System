#!/usr/bin/env node
// Prepares the live field demo of Sprint 8 (docs/backlog/sprint-08.md section 5, steps 14 to 18; S8-13). See tools/demo/README.md.
// Usage: node tools/demo/src/field-demo.mjs [--name "..."] [--lat 31.935] [--lon 34.945] [--radius 1000] [--reset] [--dry-run]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { keycloakAdmin, keycloakUrl, seededAdmin } from './auth.mjs';
import { c2Url, edgeUrl } from './client.mjs';
import { createFakeBackend } from './field-demo-fake.mjs';
import { createHttpExecutor } from './field-demo-http.mjs';
import {
  describeRequest,
  FieldDemoError,
  parseArgs,
  prepare,
  reset,
  summary,
  usage,
} from './field-demo-lib.mjs';

// Git-ignored (tools/demo/.gitignore): the ids this command created and the demo password.
const stateFile = fileURLToPath(new URL('../.field-demo.json', import.meta.url));

const load = () => {
  try {
    return JSON.parse(readFileSync(stateFile, 'utf8'));
  } catch {
    return undefined;
  }
};
const save = (state) => writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`);

try {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage);
  } else {
    const state = load();
    let http;
    if (options.dryRun) {
      const fake = createFakeBackend({ admin: seededAdmin, idPrefix: 'dry-run' });
      if (options.reset && state) fake.seed(state);
      http = (request) => {
        console.log(`[dry-run] ${describeRequest(request, { edgeUrl, keycloakUrl })}`);
        return fake.http(request);
      };
      console.log(
        options.reset
          ? '[dry-run] The calls of --reset for the saved state (nothing is sent):'
          : '[dry-run] The calls of a first run on an empty stack (nothing is sent, no state is written):',
      );
    } else {
      http = createHttpExecutor({ edgeUrl, keycloakUrl, keycloakAdmin });
    }
    const deps = {
      http,
      admin: seededAdmin,
      edgeUrl,
      password: process.env.SAR_FIELD_DEMO_PASSWORD || undefined,
      log: (line) => console.log(line),
    };
    if (options.reset) {
      const next = await reset(deps, state);
      if (!options.dryRun && next) save(next);
      if (next) console.log('Reset done. The accounts stay; a new run reuses them.');
    } else {
      const next = await prepare(deps, options, options.dryRun ? undefined : state);
      if (!options.dryRun) save(next);
      if (options.dryRun)
        console.log('\n[dry-run] A real run then prints (ids and password are placeholders):');
      console.log(summary(next, { c2Url, fieldUrl: process.env.SAR_FIELD_URL }));
    }
  }
} catch (error) {
  console.error(error instanceof FieldDemoError ? `Field demo: ${error.message}` : error);
  process.exitCode = 1;
}
