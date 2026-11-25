#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const entryUrl = new URL('../dist/cli.js', import.meta.url);
if (!existsSync(fileURLToPath(entryUrl))) {
  console.error(
    'Error: @sar/fixture-gen is not built yet. Run "npm run build -w @sar/fixture-gen".',
  );
  process.exit(1);
}

await import(entryUrl.href);
