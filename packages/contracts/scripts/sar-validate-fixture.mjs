#!/usr/bin/env node
// Committed launcher for the `sar-validate-fixture` bin. npm links a bin only if its target exists when
// `npm ci` runs, and dist/ is built later, so the bin points here and this file loads the build.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const entryUrl = new URL('../dist/cli.js', import.meta.url);
if (!existsSync(fileURLToPath(entryUrl))) {
  console.error(
    'Error: @sar/contracts is not built yet. Run "npm run build -w @sar/contracts" and try again.',
  );
  process.exit(1);
}

await import(entryUrl.href);
